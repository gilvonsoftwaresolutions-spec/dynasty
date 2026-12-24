import 'dart:convert';

import 'package:flutter_secure_storage/flutter_secure_storage.dart';

import 'auth_shapes.dart';
import 'token_store.dart';

/// Keeps the tokens encrypted: in the Keychain on iOS, and with a Keystore key
/// on Android.
class SecureTokenStore implements TokenStore {
  const SecureTokenStore([
    this._storage = const FlutterSecureStorage(
      // Never copied to another phone through a backup.
      iOptions: IOSOptions(
        accessibility: KeychainAccessibility.first_unlock_this_device,
      ),
    ),
  ]);

  static const _key = 'session';

  final FlutterSecureStorage _storage;

  @override
  Future<SessionTokens?> read() async {
    try {
      final text = await _storage.read(key: _key);
      return text == null ? null : SessionTokens.fromJson(jsonDecode(text));
    } on Exception {
      // Unreadable, for example after the phone lost its encryption key. The
      // user signs in again instead of being stuck.
      await clear();
      return null;
    }
  }

  // One entry, so the two tokens can never get out of step.
  @override
  Future<void> write(SessionTokens tokens) =>
      _storage.write(key: _key, value: jsonEncode(tokens.toJson()));

  @override
  Future<void> clear() => _storage.delete(key: _key);
}
