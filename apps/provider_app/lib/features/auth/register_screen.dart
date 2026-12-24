import 'dart:async';
import 'dart:convert';
import 'dart:math';

import 'package:go_router/go_router.dart';
import 'package:material_ui/material_ui.dart';

import '../../core/app_services.dart';
import '../../core/router/routes.dart';
import 'auth_form.dart';

class RegisterScreen extends StatefulWidget {
  const RegisterScreen({super.key, required this.services});

  final AppServices services;

  @override
  State<RegisterScreen> createState() => _RegisterScreenState();
}

class _RegisterScreenState extends State<RegisterScreen> with ServerForm {
  final _email = TextEditingController();
  final _phone = TextEditingController();
  final _password = TextEditingController(); // secret-scan: allow

  /// Kept while the same details are sent again, for example after a lost
  /// answer, so that only one account is made.
  String? _key;
  String? _keyFor;

  /// `rider` or `driver`. Nothing is chosen for the user.
  String? _type;

  @override
  void dispose() {
    _email.dispose();
    _phone.dispose();
    _password.dispose();
    super.dispose();
  }

  String _keyOf(Object body) {
    final text = jsonEncode(body);
    if (text != _keyFor) {
      final random = Random.secure();
      _key = base64Url.encode(List.generate(18, (_) => random.nextInt(256)));
      _keyFor = text;
    }
    return _key!;
  }

  void _register() {
    if (busy) return;
    final email = _email.text.trim();
    final phone = _phone.text.trim();
    final complete = filledIn({
      if (_type == null) 'accountType': 'Choose rider or driver',
      if (email.isEmpty && phone.isEmpty)
        'email': 'Enter an email or a phone number',
      if (_password.text.isEmpty) 'password': 'Choose a password',
    });
    if (!complete) return;
    final body = {
      'accountType': _type!,
      if (email.isNotEmpty) 'email': email,
      if (phone.isNotEmpty) 'phone': phone,
      'password': _password.text,
    };
    unawaited(
      send(
        () async {
          await widget.services
              .idempotentApi(_keyOf(body))
              .postAuthRegister(body: body);
          if (!mounted) return;
          // Replaces this page: going back must not offer to register again.
          context.pushReplacement(
            Uri(
              path: Routes.verify,
              queryParameters: {
                if (email.isNotEmpty) 'email': email,
                if (phone.isNotEmpty) 'phone': phone,
              },
            ).toString(),
          );
        },
        inputs: const {
          'accountType': 'accountType',
          'email': 'email',
          'phone': 'phone',
          'password': 'password',
        },
      ),
    );
  }

  @override
  Widget build(BuildContext context) {
    return AuthPage(
      title: 'Create an account',
      error: formError,
      children: [
        SegmentedButton<String>(
          emptySelectionAllowed: true,
          segments: const [
            ButtonSegment(value: 'rider', label: Text('Rider')),
            ButtonSegment(value: 'driver', label: Text('Driver')),
          ],
          selected: {?_type},
          onSelectionChanged: (chosen) {
            setState(() => _type = chosen.firstOrNull);
            clearError('accountType');
          },
        ),
        if (errors['accountType'] case final text?)
          Text(
            text,
            style: TextStyle(color: Theme.of(context).colorScheme.error),
          ),
        const Text('Give an email, a phone number, or both.'),
        AuthField(
          label: 'Email',
          controller: _email,
          error: errors['email'],
          keyboardType: TextInputType.emailAddress,
          autofillHints: const [AutofillHints.email],
          onChanged: () => clearError('email'),
        ),
        AuthField(
          label: 'Phone number',
          controller: _phone,
          error: errors['phone'],
          keyboardType: TextInputType.phone,
          autofillHints: const [AutofillHints.telephoneNumber],
          onChanged: () {
            clearError('phone');
            clearError('email');
          },
        ),
        AuthField(
          label: 'Password',
          controller: _password,
          error: errors['password'],
          secret: true,
          autofillHints: const [AutofillHints.newPassword],
          onChanged: () => clearError('password'),
        ),
        SubmitButton(
          label: 'Create account',
          busy: busy,
          onPressed: _register,
        ),
      ],
    );
  }
}
