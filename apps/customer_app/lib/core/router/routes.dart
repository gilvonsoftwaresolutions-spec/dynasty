import '../session/session_controller.dart';

abstract final class Routes {
  static const starting = '/starting';
  static const signIn = '/sign-in';
  static const register = '/register';
  static const verify = '/verify';
  static const forgotPassword = '/forgot-password'; // secret-scan: allow
  static const resetPassword = '/reset-password';

  /// The pages a signed-out visitor may open.
  static const public = [
    signIn,
    register,
    verify,
    forgotPassword,
    resetPassword,
  ];
  static const noAccess = '/no-access';
  static const unavailable = '/unavailable';
  static const home = '/home';
  static const activity = '/activity';
  static const account = '/account';

  /// The pages inside the shell. Only a customer may open them.
  static const protected = [home, activity, account];
}

/// Where to go instead of [location], or null to stay.
String? redirectFor(SessionState state, String location) {
  final gate = switch (state) {
    SessionStarting() => Routes.starting,
    SessionSignedOut() => Routes.signIn,
    SessionNoAccess() => Routes.noAccess,
    SessionUnavailable() => Routes.unavailable,
    SessionReady() => null,
  };
  if (state is SessionSignedOut && Routes.public.contains(location)) {
    return null;
  }
  if (gate != null) return location == gate ? null : gate;
  final inside = Routes.protected.any(
    (route) => location == route || location.startsWith('$route/'),
  );
  return inside ? null : Routes.home;
}
