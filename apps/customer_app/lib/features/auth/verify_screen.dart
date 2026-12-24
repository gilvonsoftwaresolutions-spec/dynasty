import 'dart:async';

import 'package:go_router/go_router.dart';
import 'package:material_ui/material_ui.dart';

import '../../core/api/generated/dynasty_api.g.dart';
import '../../core/router/routes.dart';
import 'auth_form.dart';

/// Confirms an email or a phone number with the code sent to it. After
/// registering with both, one and then the other.
class VerifyScreen extends StatefulWidget {
  const VerifyScreen({super.key, required this.api, this.email, this.phone});

  final DynastyApi api;
  final String? email;
  final String? phone;

  @override
  State<VerifyScreen> createState() => _VerifyScreenState();
}

class _VerifyScreenState extends State<VerifyScreen> with ServerForm {
  late final _waiting = [?widget.email, ?widget.phone];
  late final _identifier = TextEditingController(text: _waiting.firstOrNull);
  final _code = TextEditingController();
  String? _notice;

  static const _inputs = {
    'email': 'identifier',
    'phone': 'identifier',
    'code': 'code',
  };

  @override
  void initState() {
    super.initState();
    // The server sends nothing by itself after registering.
    if (_waiting.isNotEmpty) {
      WidgetsBinding.instance.addPostFrameCallback((_) => _sendCode());
    }
  }

  @override
  void dispose() {
    _identifier.dispose();
    _code.dispose();
    super.dispose();
  }

  Map<String, String> _missingIdentifier() => {
    if (_identifier.text.trim().isEmpty)
      'identifier': 'Enter your email or phone number',
  };

  void _sendCode() {
    if (!mounted || busy || !filledIn(_missingIdentifier())) return;
    _notice = null;
    final body = identifierBody(_identifier.text);
    unawaited(
      send(() async {
        final answer = body.containsKey('email')
            ? await widget.api.postAuthEmailVerifyRequest(body: body)
            : await widget.api.postAuthPhoneOtp(body: body);
        if (answer case {'message': final String message}) _notice = message;
      }, inputs: _inputs),
    );
  }

  void _confirm() {
    if (busy) return;
    final complete = filledIn({
      ..._missingIdentifier(),
      if (_code.text.trim().isEmpty) 'code': 'Enter the code',
    });
    if (!complete) return;
    final contact = identifierBody(_identifier.text);
    final body = {...contact, 'code': _code.text.trim()};
    unawaited(
      send(() async {
        contact.containsKey('email')
            ? await widget.api.postAuthEmailVerify(body: body)
            : await widget.api.postAuthPhoneVerify(body: body);
        if (!mounted) return;
        // By kind: the same number can be typed in more than one way.
        _waiting.removeWhere(
          (w) => identifierBody(w).keys.single == contact.keys.single,
        );
        if (_waiting.isEmpty) {
          _leave(done: true);
          return;
        }
        _identifier.text = _waiting.first;
        _code.clear();
        // After this call has finished, or the next one is ignored as a repeat.
        WidgetsBinding.instance.addPostFrameCallback((_) => _sendCode());
      }, inputs: _inputs),
    );
  }

  void _leave({bool done = false}) => context.go(
    Uri(
      path: Routes.signIn,
      queryParameters: {
        'id': ?(_identifier.text.trim().isEmpty
            ? null
            : _identifier.text.trim()),
        if (done) 'done': 'verified',
      },
    ).toString(),
  );

  @override
  Widget build(BuildContext context) {
    return AuthPage(
      title: 'Confirm email or phone',
      notice: _notice,
      error: formError,
      children: [
        AuthField(
          label: 'Email or phone number',
          controller: _identifier,
          error: errors['identifier'],
          keyboardType: TextInputType.emailAddress,
          onChanged: () => clearError('identifier'),
        ),
        OutlinedButton(
          onPressed: busy ? null : _sendCode,
          child: const Text('Send code'),
        ),
        AuthField(
          label: 'Code',
          controller: _code,
          error: errors['code'],
          keyboardType: TextInputType.number,
          autofillHints: const [AutofillHints.oneTimeCode],
          onChanged: () => clearError('code'),
        ),
        SubmitButton(label: 'Confirm', busy: busy, onPressed: _confirm),
        TextButton(onPressed: _leave, child: const Text('Do this later')),
      ],
    );
  }
}
