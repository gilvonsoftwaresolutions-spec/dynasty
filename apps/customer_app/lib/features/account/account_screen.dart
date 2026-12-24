import 'dart:async';

import 'package:material_ui/material_ui.dart';

import '../../core/api/generated/dynasty_api.g.dart';
import '../../core/theme/app_theme.dart';
import '../../core/widgets/status_views.dart';

/// Checks the account with the server and lets the user log out. Profile
/// screens are later tasks.
class AccountScreen extends StatefulWidget {
  const AccountScreen({super.key, required this.api, required this.onLogOut});

  final DynastyApi api;
  final Future<void> Function() onLogOut;

  @override
  State<AccountScreen> createState() => _AccountScreenState();
}

class _AccountScreenState extends State<AccountScreen> {
  bool _leaving = false;

  Future<void> _logOut() async {
    setState(() => _leaving = true);
    await widget.onLogOut();
    if (mounted) setState(() => _leaving = false);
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
