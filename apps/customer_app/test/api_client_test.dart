import 'dart:convert';

import 'package:customer_app/core/api/api_client.dart';
import 'package:customer_app/core/api/api_exception.dart';
import 'package:customer_app/core/api/api_request.dart';
import 'package:customer_app/core/api/generated/dynasty_api.g.dart';
import 'package:customer_app/core/api/http_transport.dart';
import 'package:flutter_test/flutter_test.dart';

import 'support/fakes.dart';

void main() {
  late FakeServer server;
  late DynastyApi api;

  setUp(() async {
    server = FakeServer();
    final app = services(server, MemoryTokenStore());
    await app.session.signIn(oldTokens);
    api = app.api;
  });

  test('builds the address and sends the token', () async {
    await api.getRequestsById('a b/c', query: {'page': 2, 'status': null});

    final sent = server.requests.single;
    expect(sent.method, 'GET');
    expect(
      sent.uri.toString(),
      'https://api.test/api/v1/requests/a%20b%2Fc?page=2',
    );
    expect(sent.token, 'a1');
    expect(sent.headers.containsKey('content-type'), isFalse);
  });

  test('sends a body as JSON', () async {
    await api.postRequestsByIdCancel('1', body: {'reason': 'late'});

    final sent = server.requests.single;
    expect(sent.headers['content-type'], startsWith('application/json'));
    expect(jsonDecode(sent.body!), {'reason': 'late'});
  });

  test('sends no token to a public address', () async {
    server.forced = const HttpReply(200, '{"status":"ok"}');
    final client = ApiClient(
      baseUri: Uri.parse('https://api.test/api/v1'),
      transport: _Public(server),
      tokens: services(server, MemoryTokenStore()).session,
    );

    final health = await DynastyApi(client.send).getHealth();

    expect(health.status, 'ok');
    expect(server.requests.single.token, isNull);
  });

  test('turns an error body into a typed error', () async {
    server.forced = const HttpReply(
      400,
      '{"error":{"code":"VALIDATION_FAILED","message":"Check the form",'
      '"details":{"phone":"Required"}}}',
    );

    await expectLater(
      api.getMe(),
      throwsA(
        isA<ServerException>()
            .having((e) => e.status, 'status', 400)
            .having((e) => e.code, 'code', ApiErrorCode.validationFailed)
            .having((e) => e.message, 'message', 'Check the form')
            .having((e) => e.details, 'details', {'phone': 'Required'}),
      ),
    );
  });

  test('copes with an answer that is not ours', () async {
    server.forced = const HttpReply(502, '<html>Bad gateway</html>');
    await expectLater(
      api.getMe(),
      throwsA(
        isA<ServerException>()
            .having((e) => e.status, 'status', 502)
            .having((e) => e.code, 'code', isNull),
      ),
    );

    server.forced = const HttpReply(200, '<html>Wi-Fi sign-in</html>');
    await expectLater(api.getMe(), throwsA(isA<ServerException>()));
  });

  test('keeps the wait time of a rate limit', () async {
    server.forced = const HttpReply(
      429,
      '{"error":{"code":"VALIDATION_FAILED","message":"Too many requests"}}',
      retryAfter: Duration(seconds: 30),
    );

    await expectLater(
      api.getMe(),
      throwsA(
        isA<ServerException>().having(
          (e) => e.retryAfter,
          'retryAfter',
          const Duration(seconds: 30),
        ),
      ),
    );
  });

  test('reports a missing API address without calling anything', () async {
    final client = ApiClient(baseUri: null, transport: server);

    await expectLater(
      client.send(const ApiRequest('GET', '/health')),
      throwsA(isA<MissingApiAddressException>()),
    );
    expect(server.requests, isEmpty);
  });
}

/// Answers without looking at the token, like a public address.
class _Public implements HttpTransport {
  _Public(this.server);

  final FakeServer server;

  @override
  Future<HttpReply> send(
    String method,
    Uri uri,
    Map<String, String> headers,
    String? body,
  ) async {
    server.requests.add(SentRequest(method, uri, headers, body));
    return server.forced!;
  }
}
