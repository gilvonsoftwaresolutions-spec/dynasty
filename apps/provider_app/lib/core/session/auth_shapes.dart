// PROPOSED: the contract does not define these bodies yet (openapi.json says
// "The response shape is not defined yet"). Tasks 5 and 6 must match them, or
// this is the only file to change.

/// The two tokens of a signed-in user.
class SessionTokens {
  const SessionTokens({required this.accessToken, required this.refreshToken});

  /// Reads `{"accessToken": "...", "refreshToken": "..."}`.
  factory SessionTokens.fromJson(Object? json) {
    if (json
        case {
          'accessToken': final String access,
          'refreshToken': final String refresh,
        }
        when access.isNotEmpty && refresh.isNotEmpty) {
      return SessionTokens(accessToken: access, refreshToken: refresh);
    }
    throw const FormatException('Unexpected tokens');
  }

  final String accessToken;
  final String refreshToken;

  Map<String, String> toJson() => {
    'accessToken': accessToken,
    'refreshToken': refreshToken,
  };
}

/// The body of `POST /auth/refresh`.
Map<String, String> refreshBody(String refreshToken) => {
  'refreshToken': refreshToken,
};

/// The roles in the answer of `GET /me`: `{"roles": ["rider"]}`.
Set<String> rolesFromMe(Object? json) {
  if (json case {'roles': final List<Object?> roles}) {
    return roles.whereType<String>().toSet();
  }
  throw const FormatException('Unexpected answer from /me');
}
