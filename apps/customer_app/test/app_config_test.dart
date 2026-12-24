import 'dart:convert';
import 'dart:io';

import 'package:customer_app/core/config/app_config.dart';
import 'package:flutter_test/flutter_test.dart';

void main() {
  Uri? parse(String url, [String environment = 'staging']) =>
      AppConfig.parseApiUrl(url, environment);

  test('accepts HTTPS, and plain HTTP only in development', () {
    expect(parse('https://api.example.com/api/v1'), isNotNull);
    expect(parse('http://api.example.com/api/v1'), isNull);
    expect(parse('http://10.0.2.2:4000/api/v1', 'development'), isNotNull);
  });

  test('rejects missing and placeholder addresses', () {
    expect(parse(''), isNull);
    expect(parse('api.example.com'), isNull);
    expect(parse('https://staging.example.invalid/api/v1'), isNull);
  });

  test('every settings file names an address under /api/v1', () {
    for (final name in ['development', 'staging', 'production']) {
      final settings =
          jsonDecode(File('config/$name.json').readAsStringSync()) as Map;
      expect(settings['APP_ENV'], name);
      expect(settings['API_URL'], endsWith('/api/v1'));
    }
  });
}
