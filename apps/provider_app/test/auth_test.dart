import 'dart:convert';

import 'package:provider_app/app/app.dart';
import 'package:provider_app/core/api/http_transport.dart';
import 'package:provider_app/core/queue/offline_queue.dart';
import 'package:provider_app/core/router/routes.dart';
import 'package:provider_app/core/session/session_controller.dart';
import 'package:provider_app/features/auth/auth_form.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:material_ui/material_ui.dart';

import 'support/fakes.dart';

/// Adds the sign-in addresses to [FakeServer].
class AuthServer extends FakeServer {
  /// The next answer for an address, by the end of its path.
  final replies = <String, HttpReply>{};

  @override
  Future<HttpReply> send(
    String method,
    Uri uri,
    Map<String, String> headers,
    String? body,
  ) async {
    final path = uri.path.replaceFirst('/api/v1', '');
    // Job steps stay waiting: the server is busy.
    if (path.startsWith('/provider/')) return const HttpReply(503, '');
    if (!path.startsWith('/auth/') || path == '/auth/refresh') {
      return super.send(method, uri, headers, body);
    }
    requests.add(SentRequest(method, uri, headers, body));
    return replies.remove(path) ??
        (path == '/auth/login'
            ? tokensReply('a1', 'r1')
            : const HttpReply(200, '{}'));
  }

  List<SentRequest> to(String path) =>
      requests.where((r) => r.uri.path == '/api/v1$path').toList();

  Object? bodyOf(String path) => jsonDecode(to(path).last.body!);
}

HttpReply fieldsReply(int status, String code, Map<String, String> fields) =>
    HttpReply(
      status,
      jsonEncode({
        'error': {
          'code': code,
          'message': 'The request is not valid',
          'details': {'fields': fields},
        },
      }),
    );

void main() {
  late AuthServer server;
  late MemoryTokenStore store;

  setUp(() {
    server = AuthServer();
    store = MemoryTokenStore();
  });

  Future<void> open(WidgetTester tester) async {
    await tester.pumpWidget(App(services: services(server, store)));
    await tester.pumpAndSettle();
  }

  Future<void> tap(WidgetTester tester, Finder finder) async {
    await tester.ensureVisible(finder);
    await tester.tap(finder);
    await tester.pumpAndSettle();
  }

  Finder button(String label) => find.widgetWithText(FilledButton, label);
  Future<void> type(WidgetTester tester, String label, String text) =>
      tester.enterText(find.widgetWithText(TextField, label), text);

  test('field messages read as sentences', () {
    expect(
      fieldMessage('email', 'is already registered'),
      'Email is already registered',
    );
    expect(
      fieldMessage('email', 'give an email or a phone number'),
      'Give an email or a phone number',
    );
  });

  test('only signed-out visitors open the sign-in pages', () {
    for (final page in Routes.public) {
      expect(redirectFor(const SessionSignedOut(), page), isNull);
      expect(redirectFor(const SessionReady(), page), Routes.home);
    }
  });

  testWidgets('the full journey', (tester) async {
    await open(tester);
    await tap(tester, find.text('Create an account'));
    await tap(tester, find.text('Driver'));
    await type(tester, 'Email', 'amina@example.com');
    await type(tester, 'Phone number', '0712345678');
    await type(tester, 'Password', 'long-enough-1');
    await tap(tester, button('Create account'));

    expect(server.bodyOf('/auth/register'), {
      'accountType': 'driver',
      'email': 'amina@example.com',
      'phone': '0712345678',
      'password': 'long-enough-1',
    });
    expect(
      server.to('/auth/register').single.headers['idempotency-key'],
      isNotEmpty,
    );
    expect(server.to('/auth/email/verify-request'), hasLength(1));

    await type(tester, 'Code', '12345678');
    await tap(tester, button('Confirm'));
    expect(server.to('/auth/phone/otp'), hasLength(1));
    await type(tester, 'Code', '87654321');
    await tap(tester, button('Confirm'));
    expect(find.text('Confirmed. You can now log in.'), findsOneWidget);

    await tap(tester, find.text('Forgot password?'));
    await type(tester, 'Email or phone number', '0712345678');
    await tap(tester, button('Send code'));
    await type(tester, 'Code', '11112222');
    await type(tester, 'New password', 'another-long-2');
    await tap(tester, button('Change password'));
    expect(server.bodyOf('/auth/password/reset'), {
      'phone': '0712345678',
      'code': '11112222',
      'password': 'another-long-2',
    });

    await type(tester, 'Password', 'another-long-2');
    await tap(tester, button('Log in'));
    expect(find.byType(NavigationBar), findsOneWidget);
    expect(store.saved, isNotNull);

    await tap(tester, find.widgetWithText(NavigationDestination, 'Account'));
    await tap(tester, find.text('Log out'));
    expect(server.to('/auth/logout').single.token, 'a1');
    expect(store.saved, isNull);
    expect(button('Log in'), findsOneWidget);
  });

  testWidgets('shows server errors under their fields', (tester) async {
    server.replies['/auth/register'] = fieldsReply(409, 'CONFLICT', {
      'email': 'is already registered',
    });
    await open(tester);
    await tap(tester, find.text('Create an account'));
    await tap(tester, find.text('Rider'));
    await type(tester, 'Email', 'amina@example.com');
    await type(tester, 'Password', 'long-enough-1');
    await tap(tester, button('Create account'));

    expect(find.text('Email is already registered'), findsOneWidget);
    await type(tester, 'Email', 'other@example.com');
    await tester.pump();
    expect(find.text('Email is already registered'), findsNothing);
  });

  testWidgets('a retry reuses the key; changed details do not', (tester) async {
    const failure = HttpReply(500, '');
    await open(tester);
    await tap(tester, find.text('Create an account'));
    await tap(tester, find.text('Rider'));
    await type(tester, 'Email', 'amina@example.com');
    await type(tester, 'Password', 'long-enough-1');
    for (final email in [null, null, 'b@example.com']) {
      if (email != null) await type(tester, 'Email', email);
      server.replies['/auth/register'] = failure;
      await tap(tester, button('Create account'));
    }

    final keys = [
      for (final r in server.to('/auth/register')) r.headers['idempotency-key'],
    ];
    expect(keys[0], keys[1]);
    expect(keys[2], isNot(keys[0]));
  });

  testWidgets('a refused login stays on the form', (tester) async {
    server.replies['/auth/login'] = errorReply(
      401,
      'NOT_SIGNED_IN',
      'Wrong email, phone or password',
    );
    await open(tester);
    await type(tester, 'Email or phone number', 'amina@example.com');
    await type(tester, 'Password', 'wrong-password');
    await tap(tester, button('Log in'));

    expect(find.text('Wrong email, phone or password'), findsOneWidget);
    expect(store.saved, isNull);
  });

  testWidgets('registering needs rider or driver', (tester) async {
    await open(tester);
    await tap(tester, find.text('Create an account'));
    await type(tester, 'Email', 'amina@example.com');
    await type(tester, 'Password', 'long-enough-1');
    await tap(tester, button('Create account'));

    expect(find.text('Choose rider or driver'), findsOneWidget);
    expect(server.requests, isEmpty);
  });

  testWidgets('logging out asks before losing unsent work', (tester) async {
    store.saved = oldTokens;
    final app = services(server, store);
    await app.queue.add(JobStep.arrive, 'job-1');
    await tester.pumpWidget(App(services: app));
    await tester.pumpAndSettle();
    await tap(tester, find.widgetWithText(NavigationDestination, 'Account'));

    await tap(tester, find.text('Log out'));
    await tap(tester, find.text('Stay'));
    expect(app.queue.waiting, hasLength(1));
    expect(store.saved, isNotNull);
    expect(server.to('/auth/logout'), isEmpty);

    await tap(tester, find.text('Log out'));
    await tap(tester, find.text('Log out anyway'));
    expect(app.queue.waiting, isEmpty);
    expect(store.saved, isNull);
  });

  test('an account without access keeps the waiting work', () async {
    server.roles = ['customer'];
    store.saved = oldTokens;
    final app = services(server, store);
    await app.queue.add(JobStep.arrive, 'job-1');
    await app.controller.start();
    await app.controller.signOut();

    expect(app.queue.waiting, hasLength(1));
  });

  testWidgets('empty fields are not sent', (tester) async {
    await open(tester);
    await tap(tester, button('Log in'));

    expect(find.text('Enter your password'), findsOneWidget);
    expect(server.requests, isEmpty);
  });

  testWidgets('another role cannot use the app', (tester) async {
    server.roles = ['customer'];
    await open(tester);
    await type(tester, 'Email or phone number', '0712345678');
    await type(tester, 'Password', 'long-enough-1');
    await tap(tester, button('Log in'));

    expect(find.text('Not a rider or driver account'), findsOneWidget);
  });

  testWidgets('logging out works when the server fails', (tester) async {
    store.saved = oldTokens;
    await open(tester);
    await tap(tester, find.widgetWithText(NavigationDestination, 'Account'));
    server.replies['/auth/logout'] = const HttpReply(503, '');
    await tap(tester, find.text('Log out'));

    expect(store.saved, isNull);
    expect(button('Log in'), findsOneWidget);
  });
}
