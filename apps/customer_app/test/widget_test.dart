import 'package:customer_app/app/app.dart';
import 'package:customer_app/core/app_services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:material_ui/material_ui.dart';

import 'support/fakes.dart';

void main() {
  late FakeServer server;
  late MemoryTokenStore store;

  setUp(() {
    server = FakeServer();
    store = MemoryTokenStore(oldTokens);
  });

  Future<void> open(WidgetTester tester, [AppServices? app]) async {
    await tester.pumpWidget(App(services: app ?? services(server, store)));
    await tester.pumpAndSettle();
  }

  Finder tab(String label) => find.widgetWithText(NavigationDestination, label);

  testWidgets('a signed-out user sees no protected page', (tester) async {
    store.saved = null;
    await open(tester);

    expect(find.text('Create an account'), findsOneWidget);
    expect(find.byType(NavigationBar), findsNothing);
  });

  testWidgets('a customer can move between the tabs', (tester) async {
    await open(tester);
    expect(find.text('Welcome to Dynasty Metro'), findsOneWidget);

    await tester.tap(tab('Activity'));
    await tester.pumpAndSettle();
    expect(find.textContaining('requests cannot be listed'), findsOneWidget);

    await tester.tap(tab('Account'));
    await tester.pumpAndSettle();
    expect(find.text('Your account is connected.'), findsOneWidget);
  });

  testWidgets('shows the offline screen and recovers', (tester) async {
    server.offline = true;
    await open(tester);
    expect(find.text('You are offline'), findsOneWidget);

    server.offline = false;
    await tester.tap(find.text('Try again'));
    await tester.pumpAndSettle();
    expect(find.text('Welcome to Dynasty Metro'), findsOneWidget);
  });

  testWidgets('shows an error state inside the app', (tester) async {
    await open(tester);
    server.forced = errorReply(500, 'INTERNAL_ERROR', 'secret detail');

    await tester.tap(tab('Account'));
    await tester.pumpAndSettle();
    expect(find.text('Something went wrong'), findsOneWidget);
    expect(find.textContaining('secret detail'), findsNothing);

    server.forced = null;
    await tester.tap(find.text('Try again'));
    await tester.pumpAndSettle();
    expect(find.text('Your account is connected.'), findsOneWidget);
  });

  testWidgets('keeps other roles out and lets them sign out', (tester) async {
    server.roles = ['restaurant'];
    await open(tester);
    expect(find.text('Not a customer account'), findsOneWidget);
    expect(find.byType(NavigationBar), findsNothing);

    await tester.tap(find.text('Sign out'));
    await tester.pumpAndSettle();
    expect(find.text('Create an account'), findsOneWidget);
    expect(store.saved, isNull);
  });

  testWidgets('says when the API address is missing', (tester) async {
    await open(
      tester,
      AppServices(baseUri: null, store: store, transport: server),
    );

    expect(find.text('The app is not set up'), findsOneWidget);
    expect(find.text('Try again'), findsNothing);
  });
}
