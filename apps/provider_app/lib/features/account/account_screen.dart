import 'dart:async';

import 'package:material_ui/material_ui.dart';

import '../../core/api/generated/dynasty_api.g.dart';
import '../../core/queue/offline_queue.dart';
import '../../core/theme/app_theme.dart';
import '../../core/widgets/status_views.dart';

/// Checks the account with the server and lets the user log out. Profile
/// screens are later tasks.
class AccountScreen extends StatefulWidget {
  const AccountScreen({
    super.key,
    required this.api,
    required this.queue,
    required this.onLogOut,
  });

  final DynastyApi api;
  final OfflineQueue queue;
  final Future<void> Function() onLogOut;

  @override
  State<AccountScreen> createState() => _AccountScreenState();
}

class _AccountScreenState extends State<AccountScreen> {
  bool _leaving = false;

  Future<void> _logOut() async {
    setState(() => _leaving = true);
    // Logging out removes what has not been sent, so ask first.
    final waiting = widget.queue.waiting.length;
    if (waiting > 0 && !await _confirmLoss(waiting)) {
      if (mounted) setState(() => _leaving = false);
      return;
    }
    await widget.onLogOut();
    if (mounted) setState(() => _leaving = false);
  }

  Future<bool> _confirmLoss(int waiting) async {
    final answer = await showDialog<bool>(
      context: context,
      builder: (context) => AlertDialog(
        title: const Text('Log out?'),
        content: Text(
          'Job updates not sent yet: $waiting. They will be lost if you log '
          'out now.',
        ),
        actions: [
          TextButton(
            onPressed: () => Navigator.pop(context, false),
            child: const Text('Stay'),
          ),
          TextButton(
            onPressed: () => Navigator.pop(context, true),
            child: const Text('Log out anyway'),
          ),
        ],
      ),
    );
    return answer ?? false;
  }

  @override
  Widget build(BuildContext context) {
    return Column(
      children: [
        Expanded(
          child: AsyncView<Object?>(
            load: widget.api.getMe,
            builder: (context, _) => const MessageView(
              icon: Icons.verified_user_outlined,
              title: 'Signed in',
              message: 'Your account is connected.',
            ),
          ),
        ),
        // Outside the loading above, so logging out also works offline.
        Padding(
          padding: const EdgeInsets.all(AppTheme.spacing),
          child: OutlinedButton(
            onPressed: _leaving ? null : () => unawaited(_logOut()),
            child: const Text('Log out'),
          ),
        ),
      ],
    );
  }
}
