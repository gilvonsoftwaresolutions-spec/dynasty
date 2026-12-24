import 'package:material_ui/material_ui.dart';

import '../../core/api/api_exception.dart';
import '../../core/theme/app_theme.dart';

/// Email when it has an "@", otherwise a phone number. The server checks it.
Map<String, String> identifierBody(String text) {
  final value = text.trim();
  return value.contains('@') ? {'email': value} : {'phone': value};
}

const _labels = {
  'email': 'Email',
  'phone': 'Phone number',
  'password': 'Password',
  'code': 'Code',
};

/// The server writes field errors to follow the field's name ("is already
/// registered"), except those that are a full instruction ("give ...").
String fieldMessage(String field, String text) {
  final label = _labels[field];
  if (label == null || text.startsWith('give ')) {
    return '${text[0].toUpperCase()}${text.substring(1)}';
  }
  return '$label $text';
}

/// Sending a form and showing what was wrong with it.
mixin ServerForm<T extends StatefulWidget> on State<T> {
  bool busy = false;

  /// By the name of the input on this screen.
  final errors = <String, String>{};
  String? formError;

  void clearError(String input) {
    if (errors.remove(input) != null || formError != null) {
      setState(() => formError = null);
    }
  }

  /// Shows [missing] and returns false when there is something to fill in.
  bool filledIn(Map<String, String> missing) {
    setState(() {
      errors
        ..clear()
        ..addAll(missing);
      formError = null;
    });
    return missing.isEmpty;
  }

  /// [inputs] says which input of this screen shows each field of the server.
  Future<void> send(
    Future<void> Function() action, {
    required Map<String, String> inputs,
  }) async {
    if (busy) return;
    setState(() {
      busy = true;
      errors.clear();
      formError = null;
    });
    try {
      await action();
    } on ApiException catch (error) {
      if (mounted) _show(error, inputs);
    } on FormatException {
      if (mounted) formError = _generic;
    } finally {
      if (mounted) setState(() => busy = false);
    }
  }

  static const _generic = 'Something went wrong. Please try again in a moment.';

  void _show(ApiException error, Map<String, String> inputs) {
    if (error case ServerException(details: {'fields': final Map fields})) {
      for (final MapEntry(:key, :value) in fields.entries) {
        final input = inputs[key];
        if (input != null && value is String && value.isNotEmpty) {
          errors[input] = fieldMessage(key as String, value);
        }
      }
      if (errors.isNotEmpty) return;
    }
    formError = switch (error) {
      NetworkException() =>
        'We cannot reach Dynasty Metro. Check your internet connection and '
            'try again.',
      MissingApiAddressException() =>
        'The app is not set up: the API address is missing.',
      ServerException(status: 429) =>
        'Too many requests. Please wait a moment and try again.',
      ServerException(code: _?, :final message?, :final status)
          when status < 500 =>
        message,
      _ => _generic,
    };
  }
}

/// The frame of the signed-out pages.
class AuthPage extends StatelessWidget {
  const AuthPage({
    super.key,
    required this.title,
    required this.children,
    this.notice,
    this.error,
  });

  final String title;
  final String? notice;
  final String? error;
  final List<Widget> children;

  @override
  Widget build(BuildContext context) {
    final colors = Theme.of(context).colorScheme;
    return Scaffold(
      appBar: AppBar(title: Text(title)),
      body: SafeArea(
        child: SingleChildScrollView(
          padding: const EdgeInsets.all(AppTheme.spacing),
          child: AutofillGroup(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.stretch,
              spacing: AppTheme.spacing,
              children: [
                if (notice case final text?)
                  Semantics(liveRegion: true, child: Text(text)),
                if (error case final text?)
                  Semantics(
                    liveRegion: true,
                    child: Text(text, style: TextStyle(color: colors.error)),
                  ),
                ...children,
              ],
            ),
          ),
        ),
      ),
    );
  }
}

class AuthField extends StatefulWidget {
  const AuthField({
    super.key,
    required this.label,
    required this.controller,
    required this.onChanged,
    this.error,
    this.enabled = true,
    this.secret = false,
    this.keyboardType,
    this.autofillHints,
  });

  final String label;
  final TextEditingController controller;
  final VoidCallback onChanged;
  final String? error;
  final bool enabled;

  /// Hidden, with a button to show it.
  final bool secret;
  final TextInputType? keyboardType;
  final Iterable<String>? autofillHints;

  @override
  State<AuthField> createState() => _AuthFieldState();
}

class _AuthFieldState extends State<AuthField> {
  bool _hidden = true;

  @override
  Widget build(BuildContext context) {
    return TextField(
      controller: widget.controller,
      enabled: widget.enabled,
      onChanged: (_) => widget.onChanged(),
      obscureText: widget.secret && _hidden,
      autocorrect: false,
      enableSuggestions: false,
      keyboardType: widget.keyboardType,
      autofillHints: widget.enabled ? widget.autofillHints : null,
      decoration: InputDecoration(
        labelText: widget.label,
        errorText: widget.error,
        errorMaxLines: 3,
        suffixIcon: widget.secret
            ? IconButton(
                tooltip: _hidden ? 'Show password' : 'Hide password',
                icon: Icon(_hidden ? Icons.visibility : Icons.visibility_off),
                onPressed: () => setState(() => _hidden = !_hidden),
              )
            : null,
      ),
    );
  }
}

/// The main button of a form. It cannot be pressed twice while sending.
class SubmitButton extends StatelessWidget {
  const SubmitButton({
    super.key,
    required this.label,
    required this.busy,
    required this.onPressed,
  });

  final String label;
  final bool busy;
  final VoidCallback onPressed;

  @override
  Widget build(BuildContext context) => FilledButton(
    onPressed: busy ? null : onPressed,
    child: busy
        ? const SizedBox.square(
            dimension: 20,
            child: CircularProgressIndicator(strokeWidth: 2),
          )
        : Text(label),
  );
}
