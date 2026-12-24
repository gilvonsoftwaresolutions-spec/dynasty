import 'package:material_ui/material_ui.dart';

import '../api/api_exception.dart';
import '../theme/app_theme.dart';

class LoadingView extends StatelessWidget {
  const LoadingView({super.key});

  @override
  Widget build(BuildContext context) =>
      const Center(child: CircularProgressIndicator());
}

/// A centred icon, title and message, with an optional button.
class MessageView extends StatelessWidget {
  const MessageView({
    super.key,
    required this.icon,
    required this.title,
    required this.message,
    this.actionLabel,
    this.onAction,
  });

  final IconData icon;
  final String title;
  final String message;
  final String? actionLabel;
  final VoidCallback? onAction;

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    return Center(
      // Scrolls on small screens and with large text.
      child: SingleChildScrollView(
        padding: const EdgeInsets.all(AppTheme.spacing * 2),
        child: Column(
          mainAxisSize: MainAxisSize.min,
          children: [
            Icon(icon, size: 48, color: theme.colorScheme.primary),
            const SizedBox(height: AppTheme.spacing),
            Text(
              title,
              style: theme.textTheme.titleLarge,
              textAlign: TextAlign.center,
            ),
            const SizedBox(height: AppTheme.spacing / 2),
            Text(message, textAlign: TextAlign.center),
            if (onAction != null) ...[
              const SizedBox(height: AppTheme.spacing),
              FilledButton(onPressed: onAction, child: Text(actionLabel!)),
            ],
          ],
        ),
      ),
    );
  }
}

/// The offline or error message for a failed call, with a retry button.
class FailureView extends StatelessWidget {
  const FailureView({super.key, required this.error, this.onRetry});

  final Object error;
  final VoidCallback? onRetry;

  @override
  Widget build(BuildContext context) {
    final (icon, title, message) = switch (error) {
      NetworkException() => (
        Icons.wifi_off,
        'You are offline',
        'We cannot reach Dynasty Metro. Check your internet connection and '
            'try again.',
      ),
      MissingApiAddressException() => (
        Icons.settings,
        'The app is not set up',
        'The API address is missing. Build the app with a settings file from '
            'the config folder.',
      ),
      ServerException(status: 429) => (
        Icons.hourglass_empty,
        'Too many requests',
        'Please wait a moment and try again.',
      ),
      ServerException(status: 403) => (
        Icons.lock_outline,
        'Not allowed',
        'Your account cannot open this.',
      ),
      // With a contract code the message was written by our server for users.
      ServerException(code: _?, :final message?, :final status)
          when status < 500 =>
        (Icons.error_outline, 'That did not work', message),
      _ => (
        Icons.error_outline,
        'Something went wrong',
        'Please try again in a moment.',
      ),
    };
    final retry = error is MissingApiAddressException ? null : onRetry;
    return MessageView(
      icon: icon,
      title: title,
      message: message,
      actionLabel: 'Try again',
      onAction: retry,
    );
  }
}

/// Loads something and shows loading, offline, error or the result.
class AsyncView<T> extends StatefulWidget {
  const AsyncView({super.key, required this.load, required this.builder});

  final Future<T> Function() load;
  final Widget Function(BuildContext context, T value) builder;

  @override
  State<AsyncView<T>> createState() => _AsyncViewState<T>();
}

class _AsyncViewState<T> extends State<AsyncView<T>> {
  late Future<T> _result = _load();

  // A call can fail before the screen starts listening (at once, when the phone
  // is offline). `ignore` stops that from counting as an unhandled error; the
  // FutureBuilder still receives it.
  Future<T> _load() => widget.load()..ignore();

  void _retry() {
    setState(() {
      _result = _load();
    });
  }

  @override
  Widget build(BuildContext context) {
    return FutureBuilder<T>(
      future: _result,
      builder: (context, snapshot) {
        if (snapshot.connectionState != ConnectionState.done) {
          return const LoadingView();
        }
        final error = snapshot.error;
        if (error != null) return FailureView(error: error, onRetry: _retry);
        return widget.builder(context, snapshot.data as T);
      },
    );
  }
}
