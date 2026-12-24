import 'package:material_ui/material_ui.dart';

import '../../core/widgets/status_views.dart';

class ActivityScreen extends StatelessWidget {
  const ActivityScreen({super.key});

  @override
  Widget build(BuildContext context) {
    return const MessageView(
      icon: Icons.receipt_long_outlined,
      title: 'Activity',
      message: 'Your requests cannot be listed in the app yet.',
    );
  }
}
