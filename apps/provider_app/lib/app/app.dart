import 'dart:async';

import 'package:go_router/go_router.dart';
import 'package:material_ui/material_ui.dart';

import '../core/app_services.dart';
import '../core/router/app_router.dart';
import '../core/session/session_controller.dart';
import '../core/theme/app_theme.dart';

class App extends StatefulWidget {
  const App({super.key, required this.services});

  final AppServices services;

  @override
  State<App> createState() => _AppState();
}

class _AppState extends State<App> with WidgetsBindingObserver {
  /// How often waiting actions are tried again while the app runs.
  static const _retryEvery = Duration(seconds: 30);
  Timer? _retry;

  late final SessionListenable _refresh = SessionListenable(
    widget.services.controller,
  );
  late final GoRouter _router = createRouter(widget.services, _refresh);

  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addObserver(this);
    widget.services.controller.addListener(_sessionChanged);
    widget.services.queue.load().ignore();
    _retry = Timer.periodic(_retryEvery, (_) => _send());
    unawaited(widget.services.controller.start());
  }

  void _sessionChanged() {
    if (widget.services.controller.state is SessionSignedOut) {
      unawaited(widget.services.location.stop());
    }
    _send();
  }

  void _send() => widget.services.sync().ignore();

  @override
  void didChangeAppLifecycleState(AppLifecycleState state) {
    if (state == AppLifecycleState.resumed) _send();
  }

  @override
  void dispose() {
    _retry?.cancel();
    WidgetsBinding.instance.removeObserver(this);
    widget.services.controller.removeListener(_sessionChanged);
    _router.dispose();
    _refresh.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    return MaterialApp.router(
      title: 'Dynasty Provider',
      theme: AppTheme.light,
      darkTheme: AppTheme.dark,
      routerConfig: _router,
    );
  }
}
