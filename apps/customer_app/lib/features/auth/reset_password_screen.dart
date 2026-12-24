import 'dart:async';

import 'package:go_router/go_router.dart';
import 'package:material_ui/material_ui.dart';

import '../../core/api/generated/dynasty_api.g.dart';
import '../../core/router/routes.dart';
import 'auth_form.dart';

class ResetPasswordScreen extends StatefulWidget {
  const ResetPasswordScreen({super.key, required this.api, this.identifier});

  final DynastyApi api;
  final String? identifier;

  @override
  State<ResetPasswordScreen> createState() => _ResetPasswordScreenState();
}

class _ResetPasswordScreenState extends State<ResetPasswordScreen>
    with ServerForm {
  late final _identifier = TextEditingController(text: widget.identifier);
  final _code = TextEditingController();
  final _password = TextEditingController(); // secret-scan: allow

  @override
  void dispose() {
    _identifier.dispose();
    _code.dispose();
    _password.dispose();
    super.dispose();
  }

  void _reset() {
    if (busy) return;
    final id = _identifier.text.trim();
    final complete = filledIn({
      if (id.isEmpty) 'identifier': 'Enter your email or phone number',
      if (_code.text.trim().isEmpty) 'code': 'Enter the code',
      if (_password.text.isEmpty) 'password': 'Choose a new password',
    });
    if (!complete) return;
    unawaited(
      send(
        () async {
          await widget.api.postAuthPasswordReset(
            body: {
              ...identifierBody(id),
              'code': _code.text.trim(),
              'password': _password.text,
            },
          );
          if (!mounted) return;
          context.go(
            Uri(
              path: Routes.signIn,
              queryParameters: {'id': id, 'done': 'reset'},
            ).toString(),
          );
        },
        inputs: const {
          'email': 'identifier',
          'phone': 'identifier',
          'code': 'code',
          'password': 'password',
        },
      ),
    );
  }

  @override
  Widget build(BuildContext context) {
    return AuthPage(
      title: 'Reset password',
      notice:
          'If an account uses this email or phone number, a code is on its way.',
      error: formError,
      children: [
        AuthField(
          label: 'Email or phone number',
          controller: _identifier,
          error: errors['identifier'],
          keyboardType: TextInputType.emailAddress,
          onChanged: () => clearError('identifier'),
        ),
        AuthField(
          label: 'Code',
          controller: _code,
          error: errors['code'],
          keyboardType: TextInputType.number,
          autofillHints: const [AutofillHints.oneTimeCode],
          onChanged: () => clearError('code'),
        ),
        AuthField(
          label: 'New password',
          controller: _password,
          error: errors['password'],
          secret: true,
          autofillHints: const [AutofillHints.newPassword],
          onChanged: () => clearError('password'),
        ),
        SubmitButton(label: 'Change password', busy: busy, onPressed: _reset),
      ],
    );
  }
}
