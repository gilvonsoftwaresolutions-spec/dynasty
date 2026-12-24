import 'dart:async';

import 'package:go_router/go_router.dart';
import 'package:material_ui/material_ui.dart';

import '../../core/api/generated/dynasty_api.g.dart';
import '../../core/router/routes.dart';
import 'auth_form.dart';

class ForgotPasswordScreen extends StatefulWidget {
  const ForgotPasswordScreen({super.key, required this.api});

  final DynastyApi api;

  @override
  State<ForgotPasswordScreen> createState() => _ForgotPasswordScreenState();
}

class _ForgotPasswordScreenState extends State<ForgotPasswordScreen>
    with ServerForm {
  final _identifier = TextEditingController();

  @override
  void dispose() {
    _identifier.dispose();
    super.dispose();
  }

  void _send() {
    if (busy) return;
    final complete = filledIn({
      if (_identifier.text.trim().isEmpty)
        'identifier': 'Enter your email or phone number',
    });
    if (!complete) return;
    unawaited(
      send(
        () async {
          await widget.api.postAuthPasswordForgot(
            body: identifierBody(_identifier.text),
          );
          if (mounted) _openReset();
        },
        inputs: const {'email': 'identifier', 'phone': 'identifier'},
      ),
    );
  }

  void _openReset() {
    final id = _identifier.text.trim();
    unawaited(
      context.push(
        Uri(
          path: Routes.resetPassword,
          queryParameters: {if (id.isNotEmpty) 'id': id},
        ).toString(),
      ),
    );
  }

  @override
  Widget build(BuildContext context) {
    return AuthPage(
      title: 'Forgot password',
      error: formError,
      children: [
        const Text('We will send a code to reset your password.'),
        AuthField(
          label: 'Email or phone number',
          controller: _identifier,
          error: errors['identifier'],
          keyboardType: TextInputType.emailAddress,
          autofillHints: const [AutofillHints.username],
          onChanged: () => clearError('identifier'),
        ),
        SubmitButton(label: 'Send code', busy: busy, onPressed: _send),
        TextButton(
          onPressed: _openReset,
          child: const Text('I already have a code'),
        ),
      ],
    );
  }
}
