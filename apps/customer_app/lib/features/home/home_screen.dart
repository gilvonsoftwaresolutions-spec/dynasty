import 'package:material_ui/material_ui.dart';
import 'package:customer_app/core/config/app_config.dart';

class HomeScreen extends StatelessWidget {
  const HomeScreen({super.key});

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      appBar: AppBar(title: const Text('Dynasty Metro')),
      body: const Center(child: Text('Environment: ${AppConfig.environment}')),
    );
  }
}
