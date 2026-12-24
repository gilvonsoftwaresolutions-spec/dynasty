import 'dart:async';
import 'dart:convert';

import 'package:provider_app/core/api/api_exception.dart';
import 'package:provider_app/core/api/http_transport.dart';
import 'package:provider_app/core/app_services.dart';
import 'package:provider_app/core/location/location_tracker.dart';
import 'package:provider_app/core/queue/queue_store.dart';
import 'package:provider_app/core/session/auth_shapes.dart';
import 'package:provider_app/core/session/token_store.dart';

const oldTokens = SessionTokens(accessToken: 'a1', refreshToken: 'r1');

class MemoryTokenStore implements TokenStore {
  MemoryTokenStore([this.saved]);

  SessionTokens? saved;
  bool failWrites = false;

  @override
  Future<SessionTokens?> read() async => saved;

  @override
  Future<void> write(SessionTokens tokens) async {
    if (failWrites) throw Exception('storage is full');
    saved = tokens;
  }

  @override
  Future<void> clear() async => saved = null;
}

class SentRequest {
  SentRequest(this.method, this.uri, this.headers, this.body);

  final String method;
  final Uri uri;
  final Map<String, String> headers;
  final String? body;

  String? get token => headers['authorization']?.replaceFirst('Bearer ', '');
}

/// A stand-in server. Only [validToken] is accepted by protected addresses.
class FakeServer implements HttpTransport {
  String validToken = 'a1';
  bool offline = false;
  List<String> roles = ['rider'];

  /// What `/auth/refresh` answers.
  HttpReply refreshReply = tokensReply('a2', 'r2');

  /// Makes `/auth/refresh` wait, to test what happens in the meantime.
  Completer<void>? holdRefresh;

  /// Makes `/auth/refresh` fail as if the connection dropped.
  bool refreshUnreachable = false;

  /// Answers this instead of the normal reply for protected addresses.
  HttpReply? forced;

  final requests = <SentRequest>[];

  int count(String path) =>
      requests.where((r) => r.uri.path.endsWith(path)).length;

  @override
  Future<HttpReply> send(
    String method,
    Uri uri,
    Map<String, String> headers,
    String? body,
  ) async {
    final request = SentRequest(method, uri, headers, body);
    requests.add(request);
    if (offline) throw const NetworkException('offline');
    if (uri.path.endsWith('/auth/refresh')) {
      await holdRefresh?.future;
      if (refreshUnreachable) throw const NetworkException('dropped');
      if (refreshReply.status == 200) {
        validToken =
            (jsonDecode(refreshReply.body) as Map)['accessToken'] as String;
      }
      return refreshReply;
    }
    if (request.token != validToken) {
      return errorReply(401, 'NOT_SIGNED_IN', 'Please sign in');
    }
    return forced ?? HttpReply(200, jsonEncode({'roles': roles}));
  }
}

HttpReply tokensReply(String access, String refresh) => HttpReply(
  200,
  jsonEncode({'accessToken': access, 'refreshToken': refresh}),
);

HttpReply errorReply(int status, String code, String message) => HttpReply(
  status,
  jsonEncode({
    'error': {'code': code, 'message': message},
  }),
);

AppServices services(FakeServer server, TokenStore store) => AppServices(
  baseUri: Uri.parse('https://api.test/api/v1'),
  store: store,
  transport: server,
  queueStore: MemoryQueueStore(),
  locationSource: FakeLocationSource(),
);

class MemoryQueueStore implements QueueStore {
  String? saved;

  @override
  Future<String?> read() async => saved;

  @override
  Future<void> write(String text) async => saved = text;

  @override
  Future<void> setAside() async => saved = null;
}

class FakeLocationSource implements LocationSource {
  LocationAccess access = LocationAccess.granted;
  StreamController<LocationPoint> controller =
      StreamController<LocationPoint>();

  @override
  Future<LocationAccess> request() async => access;

  @override
  Stream<LocationPoint> points() =>
      (controller = StreamController<LocationPoint>()).stream;
}
