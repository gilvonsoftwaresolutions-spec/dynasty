import '../api/api_client.dart';
import '../api/api_exception.dart';
import '../api/generated/dynasty_api.g.dart';
import 'auth_shapes.dart';
import 'token_store.dart';

/// Holds the sign-in and renews it.
class SessionManager implements TokenSource {
  /// [api] must send no token, or renewing could call itself.
  SessionManager({required this.store, required this.api});

  final TokenStore store;
  final DynastyApi api;

  /// Called when the session ends without the user asking for it.
  void Function()? onExpired;

  SessionTokens? _tokens;
  int _generation = 0;
  Future<String>? _refreshing;
  Future<void> _lastStoreChange = Future.value();

  @override
  String? get accessToken => _tokens?.accessToken;

  @override
  int get generation => _generation;

  /// Loads the saved sign-in. Returns true when there is one.
  Future<bool> restore() async {
    // What is in memory is newer than what was saved, if saving ever failed.
    if (_tokens != null) return true;
    final generation = _generation;
    SessionTokens? saved;
    try {
      saved = await store.read();
    } on Exception {
      saved = null;
    }
    if (generation == _generation) _tokens = saved;
    return _tokens != null;
  }

  Future<void> signIn(SessionTokens tokens) {
    _replace(tokens);
    return _save(() => store.write(tokens));
  }

  /// Forgets the sign-in on this phone.
  Future<void> signOut() {
    _replace(null);
    return _save(store.clear);
  }

  @override
  Future<String> refresh(String staleToken, int generation) {
    final current = _tokens;
    if (current == null || generation != _generation) {
      return Future.error(const SessionExpiredException());
    }
    // Another call already renewed it.
    if (current.accessToken != staleToken) {
      return Future.value(current.accessToken);
    }
    final running = _refreshing;
    if (running != null) return running;

    late final Future<String> started;
    started = _renew(current.refreshToken).whenComplete(() {
      if (identical(_refreshing, started)) _refreshing = null;
    });
    return _refreshing = started;
  }

  @override
  Future<void> expire(String token) async {
    if (_tokens?.accessToken != token) return;
    await signOut();
    onExpired?.call();
  }

  Future<String> _renew(String refreshToken) async {
    final generation = _generation;
    final SessionTokens renewed;
    try {
      renewed = SessionTokens.fromJson(
        await api.postAuthRefresh(body: refreshBody(refreshToken)),
      );
    } on ServerException catch (error) {
      // Only a clear refusal ends the session. A busy or broken server, like
      // having no internet, leaves the user signed in.
      if (!const [400, 401, 403].contains(error.status)) rethrow;
      if (generation == _generation) {
        await signOut();
        onExpired?.call();
      }
      throw const SessionExpiredException();
    } on FormatException {
      throw const ServerException(200);
    }
    // The user signed out or changed while the server was answering.
    if (generation != _generation) throw const SessionExpiredException();
    _tokens = renewed;
    await _save(() => store.write(renewed));
    return renewed.accessToken;
  }

  void _replace(SessionTokens? tokens) {
    _generation++;
    _refreshing = null;
    _tokens = tokens;
  }

  /// Runs storage changes one after another, so an older write can never undo a
  /// later sign-out. A phone that cannot save still works until it is closed.
  Future<void> _save(Future<void> Function() change) =>
      _lastStoreChange = _lastStoreChange.then((_) async {
        try {
          await change();
        } on Exception {
          // Kept in memory only.
        }
      });
}
