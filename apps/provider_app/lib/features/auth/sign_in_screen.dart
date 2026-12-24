import 'dart:async';

import 'package:go_router/go_router.dart';
import 'package:material_ui/material_ui.dart';

import '../../core/app_services.dart';
import '../../core/router/routes.dart';
import '../../core/session/auth_shapes.dart';
import 'auth_form.dart';

class SignInScreen extends StatefulWidget {
  const SignInScreen({
    super.key,
    required this.services,
    this.identifier,
    this.done,
  });

  final AppServices services;
  final String? identifier;

  /// What was just finished: `verified` or `reset`.
  final String? done;

  @override
  State<SignInScreen> createState() => _SignInScreenState();
}

class _SignInScreenState extends State<SignInScreen> with ServerForm {
  late final _identifier = TextEditingController(text: widget.identifier);
  final _password = TextEditingController(); // secret-scan: allow

  @override
  void dispose() {
    _identifier.dispose();
    _password.dispose();
    super.dispose();
  }

  void _logIn() {
    if (busy) return;
    final complete = filledIn({
      if (_identifier.text.trim().isEmpty)
        'identifier': 'Enter your email or phone number',
      if (_password.text.isEmpty) 'password': 'Enter your password',
    });
    if (!complete) return;
    unawaited(
      send(
        () async {
          final answer = await widget.services.publicApi.postAuthLogin(
            body: {
              ...identifierBody(_identifier.text),
              'password': _password.text,
            },
          );
          await widget.services.controller.signIn(
            SessionTokens.fromJson(answer),
          );
        },
        inputs: const {
          'email': 'identifier',
          'phone': 'identifier',
          'password': 'password',
        },
      ),
    );
  }

  @override
  Widget build(BuildContext context) {
    return AuthPage(
      title: 'Log in',
      notice: switch (widget.done) {
        'verified' => 'Confirmed. You can now log in.',
        'reset' => 'Your password was changed. Log in with the new one.',
        _ => null,
      },
      error: formError,
      children: [
        AuthField(
          label: 'Email or phone number',
          controller: _identifier,
          error: errors['identifier'],
          keyboardType: TextInputType.emailAddress,
          autofillHints: const [AutofillHints.username],
          onChanged: () => clearError('identifier'),
        ),
        AuthField(
          label: 'Password',
          controller: _password,
          error: errors['password'],
          secret: true,
          autofillHints: const [AutofillHints.password],
          onChanged: () => clearError('password'),
        ),
        SubmitButton(label: 'Log in', busy: busy, onPressed: _logIn),
        TextButton(
          onPressed: () => context.push(Routes.forgotPassword),
          child: const Text('Forgot password?'),
        ),
        TextButton(
          onPressed: () => context.push(Routes.register),
          child: const Text('Create an account'),
        ),
        TextButton(
          onPressed: () => context.push(Routes.verify),
          child: const Text('Confirm email or phone'),
        ),
      ],
    );
  }
}
