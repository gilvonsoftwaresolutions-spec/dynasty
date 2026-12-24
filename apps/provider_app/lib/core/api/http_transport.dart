import 'dart:async';
import 'dart:convert';
import 'dart:io';

import 'api_exception.dart';

class HttpReply {
  const HttpReply(this.status, this.body, {this.retryAfter});

  final int status;
  final String body;
  final Duration? retryAfter;
}

abstract interface class HttpTransport {
  /// Throws [NetworkException] when there is no answer.
  Future<HttpReply> send(
    String method,
    Uri uri,
    Map<String, String> headers,
    String? body,
  );
}

class IoHttpTransport implements HttpTransport {
  IoHttpTransport({this.timeout = const Duration(seconds: 20)})
    : _client = HttpClient()..connectionTimeout = timeout;

  final Duration timeout;
  final HttpClient _client;

  @override
  Future<HttpReply> send(
    String method,
    Uri uri,
    Map<String, String> headers,
    String? body,
  ) async {
    HttpClientRequest? request;
    Future<HttpReply> exchange() async {
      final opened = request = await _client.openUrl(method, uri);
      // A redirect could carry the sign-in token to another server.
      opened.followRedirects = false;
      headers.forEach(opened.headers.set);
      if (body != null) {
        final bytes = utf8.encode(body);
        opened.contentLength = bytes.length;
        opened.add(bytes);
      }
      final response = await opened.close();
      final text = await response.transform(utf8.decoder).join();
      final seconds = int.tryParse(response.headers.value('retry-after') ?? '');
      return HttpReply(
        response.statusCode,
        text,
        retryAfter: seconds == null ? null : Duration(seconds: seconds),
      );
    }

    try {
      return await exchange().timeout(timeout);
    } on TimeoutException catch (error) {
      request?.abort();
      throw NetworkException(error);
    } on IOException catch (error) {
      throw NetworkException(error);
    } on FormatException catch (error) {
      // The body was not UTF-8, for example a damaged answer.
      throw NetworkException(error);
    }
  }
}
