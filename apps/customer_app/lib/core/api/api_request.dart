/// One call to the API, before the address and the sign-in token are added.
class ApiRequest {
  const ApiRequest(
    this.method,
    this.path, {
    this.authenticated = true,
    this.body,
    this.query,
    this.headers = const {},
  });

  final String method;

  /// Starts with `/` and comes after `/api/v1`.
  final String path;

  /// False for addresses the contract marks as needing no sign-in.
  final bool authenticated;

  /// Sent as JSON.
  final Object? body;

  /// Entries with a null value are left out.
  final Map<String, Object?>? query;

  /// Extra headers, for example `idempotency-key`.
  final Map<String, String> headers;

  ApiRequest withHeader(String name, String value) => ApiRequest(
    method,
    path,
    authenticated: authenticated,
    body: body,
    query: query,
    headers: {...headers, name: value},
  );
}

typedef ApiSender = Future<Object?> Function(ApiRequest request);
