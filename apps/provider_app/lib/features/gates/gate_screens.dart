import 'package:material_ui/material_ui.dart';

import '../../core/session/session_controller.dart';
import '../../core/widgets/status_views.dart';

/// The screens shown instead of the app: starting, not allowed and
/// unavailable.
class StartingScreen extends StatelessWidget {
  const StartingScreen({super.key});

  @override
  Widget build(BuildContext context) => const Scaffold(body: LoadingView());
}

class NoAccessScreen extends StatelessWidget {
  const NoAccessScreen({super.key, required this.controller});

  final SessionController controller;

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      body: SafeArea(
        child: MessageView(
          icon: Icons.lock_outline,
          title: 'Not a rider or driver account',
          message: 'This account cannot use the rider and driver app.',
          actionLabel: 'Sign out',
          onAction: controller.signOut,
        ),
      ),
    );
  }
}

class UnavailableScreen extends StatelessWidget {
  const UnavailableScreen({super.key, required this.controller});

  final SessionController controller;

  @override
  Widget build(BuildContext context) {
    final state = controller.state;
    return Scaffold(
      body: SafeArea(
        child: state is SessionUnavailable
            ? FailureView(error: state.error, onRetry: controller.start)
            : const LoadingView(),
      ),
    );
  }
}
