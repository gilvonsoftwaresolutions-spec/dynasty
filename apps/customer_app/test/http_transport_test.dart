import 'dart:convert';
import 'dart:io';

import 'package:customer_app/core/api/api_exception.dart';
import 'package:customer_app/core/api/http_transport.dart';
import 'package:flutter_test/flutter_test.dart';

void main() {
  late HttpServer server;
  late Uri base;

  setUp(() async {
    server = await HttpServer.bind(InternetAddress.loopbackIPv4, 0);
    base = Uri.parse('http://127.0.0.1:${server.port}');
  });

  tearDown(() => server.close(force: true));

  test('sends and receives over a real connection', () async {
    server.listen((request) async {
      final body = await utf8.decodeStream(request);
      request.response
        ..statusCode = 429
        ..headers.set('retry-after', '7')
        ..write('${request.headers.value('authorization')} $body');
      await request.response.close();
    });

    final reply = await IoHttpTransport().send('POST', base, {
      'authorization': 'Bearer t',
    }, 'héllo');

    expect(reply.status, 429);
    expect(reply.body, 'Bearer t héllo');
    expect(reply.retryAfter, const Duration(seconds: 7));
  });

  test('does not follow a redirect with the token', () async {
    var calls = 0;
    server.listen((request) async {
      calls++;
      request.response
        ..statusCode = 302
        ..headers.set('location', '/elsewhere');
      await request.response.close();
    });

    final reply = await IoHttpTransport().send('GET', base, {}, null);

    expect(reply.status, 302);
    expect(calls, 1);
  });

  test('a server that does not answer in time counts as offline', () async {
    server.listen((request) {});
    final transport = IoHttpTransport(
      timeout: const Duration(milliseconds: 200),
    );

    await expectLater(
      transport.send('GET', base, {}, null),
      throwsA(isA<NetworkException>()),
    );
  });

  test('a refused connection counts as offline', () async {
    await server.close(force: true);

    await expectLater(
      IoHttpTransport().send('GET', base, {}, null),
      throwsA(isA<NetworkException>()),
    );
  });
}
