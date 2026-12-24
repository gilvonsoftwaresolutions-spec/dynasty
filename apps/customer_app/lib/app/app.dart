import 'dart:async';

import 'package:go_router/go_router.dart';
import 'package:material_ui/material_ui.dart';

import '../core/app_services.dart';
import '../core/router/app_router.dart';
import '../core/theme/app_theme.dart';

class App extends StatefulWidget {
  const App({super.key, required this.services});

  final AppServices services;

  @override
  State<App> createState() => _AppState();
}

class _AppState extends State<App> {
  late final SessionListenable _refresh = SessionListenable(
    widget.services.controller,
  );
  late final GoRouter _router = createRouter(widget.services, _refresh);

  @override
  void initState() {
    super.initState();
    unawaited(widget.services.controller.start());
  }

  @override
  void dispose() {
    _router.dispose();
    _refresh.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    return MaterialApp.router(
      title: 'Dynasty Metro',
      theme: AppTheme.light,
      darkTheme: AppTheme.dark,
      routerConfig: _router,
    );
  }
}
