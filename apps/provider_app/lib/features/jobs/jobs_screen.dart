import 'package:material_ui/material_ui.dart';

import '../../core/widgets/status_views.dart';

/// Offers and jobs are later tasks.
class JobsScreen extends StatelessWidget {
  const JobsScreen({super.key});

  @override
  Widget build(BuildContext context) => const MessageView(
    icon: Icons.work_outline,
    title: 'No jobs to show',
    message: 'Jobs are not available yet.',
  );
}
