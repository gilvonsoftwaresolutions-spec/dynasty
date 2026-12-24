import 'package:material_ui/material_ui.dart';

import '../../core/widgets/status_views.dart';

class HomeScreen extends StatelessWidget {
  const HomeScreen({super.key});

  @override
  Widget build(BuildContext context) {
    return const MessageView(
      icon: Icons.storefront_outlined,
      title: 'Welcome to Dynasty Metro',
      message: 'Services are not available in the app yet.',
    );
  }
}
