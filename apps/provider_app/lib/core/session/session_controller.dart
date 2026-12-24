import '../api/api_exception.dart';
import '../api/generated/dynasty_api.g.dart';
import 'auth_shapes.dart';
import 'session_manager.dart';

/// The roles this app is for.
const providerRoles = {'rider', 'driver'};

sealed class SessionState {
  const SessionState();
}

final class SessionStarting extends SessionState {
  const SessionStarting();
}

final class SessionSignedOut extends SessionState {
  const SessionSignedOut();
}

final class SessionReady extends SessionState {
  const SessionReady([this.roles = const {}]);

  /// As the server gave them.
  final Set<String> roles;
}

/// Signed in, but the account may not use this app.
final class SessionNoAccess extends SessionState {
  const SessionNoAccess();
}

/// The account could not be checked. The sign-in is kept.
final class SessionUnavailable extends SessionState {
  const SessionUnavailable(this.error);

  final ApiException error;
}

/// Decides which part of the app the user sees. The server still checks every
/// request; this only avoids showing screens that would be refused.
class SessionController {
  SessionController({
    required this.session,
    required this.api,
    required this.hasApiAddress,
  }) {
    session.onExpired = () => _set(const SessionSignedOut());
  }

  final SessionManager session;

  /// Sends the signed-in user's token.
  final DynastyApi api;
  final bool hasApiAddress;

  /// Removes what belongs to the user when they sign out on purpose. An expired
  /// sign-in keeps it, so that work done offline is not lost.
  Future<void> Function()? onSignOut;

  SessionState _state = const SessionStarting();
  SessionState get state => _state;

  final _listeners = <void Function()>{};
  void addListener(void Function() listener) => _listeners.add(listener);
  void removeListener(void Function() listener) => _listeners.remove(listener);

  Future<void> start() async {
    _set(const SessionStarting());
    if (!hasApiAddress) {
      _set(const SessionUnavailable(MissingApiAddressException()));
      return;
    }
    if (!await session.restore()) {
      _set(const SessionSignedOut());
      return;
    }
    await _checkAccount();
  }

  /// Keeps the tokens of a successful sign-in and opens the app.
  Future<void> signIn(SessionTokens tokens) async {
    _set(const SessionStarting());
    await session.signIn(tokens);
    await _checkAccount();
  }

  /// Ends the session on the server, then forgets it on this phone. The phone
  /// signs out even when the server cannot be reached.
  Future<void> signOut() async {
    // An account that may not use this app never made the waiting actions.
    final mayClear = _state is! SessionNoAccess;
    if (session.accessToken != null) {
      try {
        await api.postAuthLogout();
      } on ApiException {
        // Signing out must always work.
      }
    }
    await session.signOut();
    try {
      if (mayClear) await onSignOut?.call();
    } catch (_) {
      // Signing out must always finish.
    }
    _set(const SessionSignedOut());
  }

  Future<void> _checkAccount() async {
    final generation = session.generation;
    SessionState next;
    try {
      final roles = rolesFromMe(await api.getMe());
      next = roles.any(providerRoles.contains)
          ? SessionReady(roles)
          : const SessionNoAccess();
    } on SessionExpiredException {
      next = const SessionSignedOut();
    } on ServerException catch (error) {
      next = error.status == 403
          ? const SessionNoAccess()
          : SessionUnavailable(error);
    } on ApiException catch (error) {
      next = SessionUnavailable(error);
    } on FormatException {
      next = const SessionUnavailable(ServerException(200));
    }
    // Ignore the answer if the user signed out in the meantime.
    if (generation == session.generation) _set(next);
  }

  void _set(SessionState state) {
    _state = state;
    for (final listener in [..._listeners]) {
      listener();
    }
  }
}
