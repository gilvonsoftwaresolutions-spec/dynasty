import 'dart:convert';

import 'api_exception.dart';
import 'api_request.dart';
import 'generated/dynasty_api.g.dart';
import 'http_transport.dart';

/// Where the sign-in token comes from, and how it is renewed.
abstract interface class TokenSource {
  String? get accessToken;

  /// Changes whenever somebody signs in or out.
  int get generation;

  /// Returns a token newer than [staleToken], renewing it at most once however
  /// many calls ask at the same time.
  Future<String> refresh(String staleToken, int generation);

  /// Signs out because the server refused [token] even after renewing it.
  Future<void> expire(String token);
}

/// Sends the generated client's requests.
class ApiClient {
  ApiClient({required this.baseUri, required this.transport, this.tokens});

  /// The address up to and including `/api/v1`. Null when it was not set.
  final Uri? baseUri;
  final HttpTransport transport;

  /// Null for a client that never sends a token.
  final TokenSource? tokens;

  Future<Object?> send(ApiRequest request) async {
    final source = request.authenticated ? tokens : null;
    if (source == null) return _decode(await _exchange(request, null));

    final token = source.accessToken; // secret-scan: allow
    final generation = source.generation;
    if (token == null) throw const SessionExpiredException();

    var reply = await _exchange(request, token);
    if (reply.status == 401) {
      // The server refused the request without acting on it, so it is safe to
      // send it once more, with the same content.
      final fresh = await source.refresh(token, generation);
      reply = await _exchange(request, fresh);
      if (reply.status == 401) {
        await source.expire(fresh);
        throw const SessionExpiredException();
      }
    }
    return _decode(reply);
  }

  Future<HttpReply> _exchange(ApiRequest request, String? token) {
    final base = baseUri;
    if (base == null) throw const MissingApiAddressException();
    final query = {
      for (final e in (request.query ?? const <String, Object?>{}).entries)
        if (e.value != null) e.key: '${e.value}',
    };
    final uri = base.replace(
      path: '${base.path.replaceFirst(RegExp(r'/+$'), '')}${request.path}',
      queryParameters: query.isEmpty ? null : query,
    );
    return transport.send(request.method, uri, {
      ...request.headers,
      'accept': 'application/json',
      if (request.body != null)
        'content-type': 'application/json; charset=utf-8',
      if (token != null) 'authorization': 'Bearer $token',
    }, request.body == null ? null : jsonEncode(request.body));
  }

  Object? _decode(HttpReply reply) {
    Object? json;
    var readable = true;
    if (reply.body.isNotEmpty) {
      try {
        json = jsonDecode(reply.body);
      } on FormatException {
        readable = false;
      }
    }
    final ok = reply.status >= 200 && reply.status < 300;
    if (ok && readable) return json;

    final error = json is Map ? json['error'] : null;
    final body = error is Map ? error : const <String, Object?>{};
    final message = body['message'];
    final details = body['details'];
    throw ServerException(
      reply.status,
      code: ApiErrorCode.tryParse(body['code']),
      message: message is String ? message : null,
      details: details is Map ? details.cast<String, Object?>() : null,
      retryAfter: reply.retryAfter,
    );
  }
}
