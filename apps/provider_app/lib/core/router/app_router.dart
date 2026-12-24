import 'package:go_router/go_router.dart';
import 'package:material_ui/material_ui.dart';

import '../../features/account/account_screen.dart';
import '../../features/jobs/jobs_screen.dart';
import '../../features/auth/forgot_password_screen.dart';
import '../../features/auth/register_screen.dart';
import '../../features/auth/reset_password_screen.dart';
import '../../features/auth/sign_in_screen.dart';
import '../../features/auth/verify_screen.dart';
import '../../features/gates/gate_screens.dart';
import '../../features/home/home_screen.dart';
import '../../features/shell/app_shell.dart';
import '../app_services.dart';
import '../session/session_controller.dart';
import 'routes.dart';

/// Tells the router to check its redirect again when the session changes.
class SessionListenable extends ChangeNotifier {
  SessionListenable(this._controller) {
    _controller.addListener(notifyListeners);
  }

  final SessionController _controller;

  @override
  void dispose() {
    _controller.removeListener(notifyListeners);
    super.dispose();
  }
}

GoRouter createRouter(AppServices services, Listenable refresh) {
  final controller = services.controller;
  StatefulShellBranch branch(String path, Widget Function() page) =>
      StatefulShellBranch(
        routes: [GoRoute(path: path, builder: (context, state) => page())],
      );

  return GoRouter(
    initialLocation: Routes.starting,
    refreshListenable: refresh,
    redirect: (context, state) => redirectFor(controller.state, state.uri.path),
    // An unknown address, for example from an old link.
    onException: (context, state, router) => router.go(Routes.home),
    routes: [
      GoRoute(
        path: Routes.starting,
        builder: (context, state) => const StartingScreen(),
      ),
      GoRoute(
        path: Routes.signIn,
        // Keyed by the address, so arriving with a new notice starts afresh.
        builder: (context, state) => SignInScreen(
          key: ValueKey(state.uri.toString()),
          services: services,
          identifier: state.uri.queryParameters['id'],
          done: state.uri.queryParameters['done'],
        ),
      ),
      GoRoute(
        path: Routes.register,
        builder: (context, state) => RegisterScreen(services: services),
      ),
      GoRoute(
        path: Routes.verify,
        builder: (context, state) => VerifyScreen(
          api: services.publicApi,
          email: state.uri.queryParameters['email'],
          phone: state.uri.queryParameters['phone'],
        ),
      ),
      GoRoute(
        path: Routes.forgotPassword,
        builder: (context, state) =>
            ForgotPasswordScreen(api: services.publicApi),
      ),
      GoRoute(
        path: Routes.resetPassword,
        builder: (context, state) => ResetPasswordScreen(
          api: services.publicApi,
          identifier: state.uri.queryParameters['id'],
        ),
      ),
      GoRoute(
        path: Routes.noAccess,
        builder: (context, state) => NoAccessScreen(controller: controller),
      ),
      GoRoute(
        path: Routes.unavailable,
        builder: (context, state) => UnavailableScreen(controller: controller),
      ),
      StatefulShellRoute.indexedStack(
        builder: (context, state, shell) => AppShell(shell: shell),
        branches: [
          branch(Routes.home, () => HomeScreen(services: services)),
          branch(Routes.jobs, () => const JobsScreen()),
          branch(
            Routes.account,
            () => AccountScreen(
              api: services.api,
              queue: services.queue,
              onLogOut: controller.signOut,
            ),
          ),
        ],
      ),
    ],
  );
}
