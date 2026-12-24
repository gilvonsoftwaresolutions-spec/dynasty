import 'package:flutter_test/flutter_test.dart';
import 'package:provider_app/app/app.dart';

import 'support/fakes.dart';

void main() {
  for (final role in ['rider', 'driver']) {
    testWidgets('a $role reaches the shell and its tabs', (tester) async {
      final server = FakeServer()..roles = [role];
      await tester.pumpWidget(
        App(services: services(server, MemoryTokenStore(oldTokens))),
      );
      await tester.pumpAndSettle();

      expect(find.text('Waiting to be sent: 0'), findsOneWidget);
      await tester.tap(find.text('Jobs').last);
      await tester.pumpAndSettle();
      expect(find.text('No jobs to show'), findsOneWidget);
    });
  }

  testWidgets('a customer account is refused', (tester) async {
    final server = FakeServer()..roles = ['customer'];
    await tester.pumpWidget(
      App(services: services(server, MemoryTokenStore(oldTokens))),
    );
    await tester.pumpAndSettle();

    expect(find.text('Not a rider or driver account'), findsOneWidget);
  });

  testWidgets('shows the offline screen and recovers', (tester) async {
    final server = FakeServer()..offline = true;
    await tester.pumpWidget(
      App(services: services(server, MemoryTokenStore(oldTokens))),
    );
    await tester.pumpAndSettle();
    expect(find.text('You are offline'), findsOneWidget);

    server.offline = false;
    await tester.tap(find.text('Try again'));
    await tester.pumpAndSettle();
    expect(find.text('Waiting to be sent: 0'), findsOneWidget);
  });
}
