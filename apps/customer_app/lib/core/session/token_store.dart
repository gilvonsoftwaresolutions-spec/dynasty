import 'auth_shapes.dart';

/// Keeps the sign-in between app starts.
abstract interface class TokenStore {
  Future<SessionTokens?> read();
  Future<void> write(SessionTokens tokens);
  Future<void> clear();
}
