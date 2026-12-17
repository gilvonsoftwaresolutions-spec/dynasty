import 'package:flutter_test/flutter_test.dart';
import 'package:customer_app/app/app.dart';

void main() {
  testWidgets('shows the first screen', (tester) async {
    await tester.pumpWidget(const App());

    expect(find.text('Dynasty Metro'), findsOneWidget);
  });
}
