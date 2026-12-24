import 'dart:async';
import 'dart:convert';

import 'package:provider_app/core/api/api_exception.dart';
import 'package:provider_app/core/api/http_transport.dart';
import 'package:provider_app/core/app_services.dart';
import 'package:flutter_test/flutter_test.dart';

import 'support/fakes.dart';

void main() {
  late FakeServer server;
  late MemoryTokenStore store;
  late AppServices app;
  late int expired;

  setUp(() async {
    server = FakeServer();
    store = MemoryTokenStore(oldTokens);
    app = services(server, store);
    await app.session.restore();
    expired = 0;
    app.session.onExpired = () => expired++;
    // The access token is now too old.
    server.validToken = 'expired';
  });

  test('renews once, saves the new tokens and repeats the request', () async {
    await app.api.getMe();

    expect(server.count('/auth/refresh'), 1);
    expect(server.count('/me'), 2);
    expect(server.requests.last.token, 'a2');
    expect(store.saved!.accessToken, 'a2');
    expect(store.saved!.refreshToken, 'r2');

    final refresh = server.requests[1];
    expect(jsonDecode(refresh.body!), {'refreshToken': 'r1'});
    expect(refresh.token, isNull);
  });

  test('renews only once for requests made at the same time', () async {
    server.holdRefresh = Completer();
    final calls = [app.api.getMe(), app.api.getMe(), app.api.getMe()];
    await Future<void>.delayed(Duration.zero);
    server.holdRefresh!.complete();

    await Future.wait(calls);

    expect(server.count('/auth/refresh'), 1);
    expect(server.count('/me'), 6);
  });

  test('does not renew again for an answer that arrives late', () async {
    await app.api.getMe();

    final token = await app.session.refresh('a1', app.session.generation);

    expect(token, 'a2');
    expect(server.count('/auth/refresh'), 1);
  });

  for (final status in [400, 401, 403]) {
    test('signs out when renewing is refused with $status', () async {
      server.refreshReply = errorReply(status, 'NOT_SIGNED_IN', 'No');

      await expectLater(
        app.api.getMe(),
        throwsA(isA<SessionExpiredException>()),
      );

      expect(store.saved, isNull);
      expect(app.session.accessToken, isNull);
      expect(expired, 1);
      expect(server.count('/me'), 1);
    });
  }

  for (final status in [429, 500, 503]) {
    test('stays signed in when renewing answers $status', () async {
      server.refreshReply = HttpReply(status, '');

      await expectLater(app.api.getMe(), throwsA(isA<ServerException>()));

      expect(store.saved!.refreshToken, 'r1');
      expect(expired, 0);
    });
  }

  test('stays signed in when the connection drops while renewing', () async {
    server.refreshUnreachable = true;

    await expectLater(app.api.getMe(), throwsA(isA<NetworkException>()));
    expect(store.saved!.refreshToken, 'r1');

    // The next try renews normally.
    server.refreshUnreachable = false;
    await app.api.getMe();
    expect(server.count('/auth/refresh'), 2);
  });

  test('keeps the old tokens when the new ones cannot be read', () async {
    server.refreshReply = const HttpReply(200, '{"accessToken":""}');

    await expectLater(app.api.getMe(), throwsA(isA<ServerException>()));
    expect(store.saved!.refreshToken, 'r1');
  });

  test('signs out instead of renewing twice for one request', () async {
    // The server hands out a token and then refuses it.
    final refusing = _RefuseProtected(server);
    final refused = AppServices(
      baseUri: Uri.parse('https://api.test/api/v1'),
      store: store,
      transport: refusing,
    );
    await refused.session.restore();

    await expectLater(
      refused.api.getMe(),
      throwsA(isA<SessionExpiredException>()),
    );

    expect(server.count('/auth/refresh'), 1);
    expect(server.count('/me'), 2);
    expect(store.saved, isNull);
  });

  test('a sign-out while renewing is not undone by the answer', () async {
    server.holdRefresh = Completer();
    final call = app.api.getMe();
    final result = expectLater(call, throwsA(isA<SessionExpiredException>()));
    await Future<void>.delayed(Duration.zero);

    await app.session.signOut();
    server.holdRefresh!.complete();
    await result;

    expect(store.saved, isNull);
    expect(app.session.accessToken, isNull);
    expect(server.count('/me'), 1);
  });

  test('an old request is never repeated as the next user', () async {
    server.holdRefresh = Completer();
    final call = app.api.getMe();
    final result = expectLater(call, throwsA(isA<SessionExpiredException>()));
    await Future<void>.delayed(Duration.zero);

    await app.session.signIn(oldTokens);
    server.holdRefresh!.complete();
    await result;

    expect(server.count('/me'), 1);
  });

  test('keeps working when the phone cannot save the new tokens', () async {
    store.failWrites = true;

    await app.api.getMe();

    expect(app.session.accessToken, 'a2');

    // Retrying the start must not go back to the old saved tokens.
    await app.controller.start();
    expect(app.session.accessToken, 'a2');
  });
}

/// Renews normally but refuses every protected request.
class _RefuseProtected implements HttpTransport {
  _RefuseProtected(this.server);

  final FakeServer server;

  @override
  Future<HttpReply> send(
    String method,
    Uri uri,
    Map<String, String> headers,
    String? body,
  ) async {
    final reply = await server.send(method, uri, headers, body);
    if (uri.path.endsWith('/auth/refresh')) return reply;
    return errorReply(401, 'NOT_SIGNED_IN', 'No');
  }
}
