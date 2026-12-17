import 'package:material_ui/material_ui.dart';
import 'package:provider_app/features/home/home_screen.dart';

class App extends StatelessWidget {
  const App({super.key});

  @override
  Widget build(BuildContext context) {
    return const MaterialApp(title: 'Dynasty Provider', home: HomeScreen());
  }
}
