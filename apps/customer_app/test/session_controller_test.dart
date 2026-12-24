import 'package:customer_app/core/api/api_exception.dart';
import 'package:customer_app/core/api/http_transport.dart';
import 'package:customer_app/core/app_services.dart';
import 'package:customer_app/core/router/routes.dart';
import 'package:customer_app/core/session/session_controller.dart';
import 'package:flutter_test/flutter_test.dart';

import 'support/fakes.dart';

void main() {
  late FakeServer server;
  late MemoryTokenStore store;
  late AppServices app;

  SessionState state() => app.controller.state;

  setUp(() {
    server = FakeServer();
    store = MemoryTokenStore(oldTokens);
    app = services(server, store);
  });

  test('without a saved sign-in the user is signed out', () async {
    store.saved = null;
    await app.controller.start();

    expect(state(), isA<SessionSignedOut>());
    expect(server.requests, isEmpty);
  });

  test('lets a customer in', () async {
    await app.controller.start();
    expect(state(), isA<SessionReady>());
  });

  test('renews an expired token while starting', () async {
    server.validToken = 'expired';
    await app.controller.start();

    expect(state(), isA<SessionReady>());
    expect(server.count('/auth/refresh'), 1);
  });

  test('refuses an account without the customer role', () async {
    server.roles = ['rider'];
    await app.controller.start();
    expect(state(), isA<SessionNoAccess>());
  });

  test('accepts the server saying forbidden', () async {
    server.forced = errorReply(403, 'FORBIDDEN', 'No');
    await app.controller.start();
    expect(state(), isA<SessionNoAccess>());
  });

  test('offline at start keeps the sign-in and can be retried', () async {
    server.offline = true;
    await app.controller.start();

    expect(
      state(),
      isA<SessionUnavailable>().having(
        (s) => s.error,
        'error',
        isA<NetworkException>(),
      ),
    );
    expect(store.saved, isNotNull);

    server.offline = false;
    await app.controller.start();
    expect(state(), isA<SessionReady>());
  });

  test('an unreadable account answer is an error, not access', () async {
    server.forced = const HttpReply(200, '{"name":"x"}');
    await app.controller.start();
    expect(state(), isA<SessionUnavailable>());
  });

  test('goes to signed out when the session ends during use', () async {
    await app.controller.start();
    server.validToken = 'expired';
    server.refreshReply = errorReply(401, 'NOT_SIGNED_IN', 'No');

    await expectLater(app.api.getMe(), throwsA(isA<SessionExpiredException>()));

    expect(state(), isA<SessionSignedOut>());
  });

  test('signing in saves the tokens and opens the app', () async {
    store.saved = null;
    await app.controller.start();

    await app.controller.signIn(oldTokens);

    expect(state(), isA<SessionReady>());
    expect(store.saved, isNotNull);
  });

  test('signing out forgets the tokens', () async {
    await app.controller.start();
    await app.controller.signOut();

    expect(state(), isA<SessionSignedOut>());
    expect(store.saved, isNull);
  });

  test('says so when the API address is missing', () async {
    app = AppServices(baseUri: null, store: store, transport: server);
    await app.controller.start();

    expect(
      state(),
      isA<SessionUnavailable>().having(
        (s) => s.error,
        'error',
        isA<MissingApiAddressException>(),
      ),
    );
  });

  group('routes', () {
    test('only a customer can open the protected pages', () {
      final gates = <SessionState, String>{
        const SessionStarting(): Routes.starting,
        const SessionSignedOut(): Routes.signIn,
        const SessionNoAccess(): Routes.noAccess,
        const SessionUnavailable(NetworkException()): Routes.unavailable,
      };
      for (final MapEntry(key: state, value: gate) in gates.entries) {
        for (final page in Routes.protected) {
          expect(redirectFor(state, page), gate);
          expect(redirectFor(state, '$page/123'), gate);
        }
        expect(redirectFor(state, gate), isNull);
      }
    });

    test('a customer leaves the gate pages and stays on the others', () {
      const ready = SessionReady();
      expect(redirectFor(ready, Routes.signIn), Routes.home);
      expect(redirectFor(ready, Routes.starting), Routes.home);
      expect(redirectFor(ready, '/homework'), Routes.home);
      expect(redirectFor(ready, Routes.activity), isNull);
      expect(redirectFor(ready, '${Routes.activity}/123'), isNull);
    });
  });
}
