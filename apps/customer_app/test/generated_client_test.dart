import 'dart:convert';
import 'dart:io';

import 'package:flutter_test/flutter_test.dart';

import '../tool/generate_api.dart';

/// Ignores layout, which only the formatter decides.
String _plain(String code) =>
    code.replaceAll(RegExp(r'\s+'), '').replaceAll(RegExp(r',(?=[)\]}])'), '');

void main() {
  test('the client matches the OpenAPI contract', () {
    final spec = jsonDecode(
      File('../../packages/contracts/openapi.json').readAsStringSync(),
    ) as Map<String, dynamic>;
    final saved = File('lib/core/api/generated/dynasty_api.g.dart')
        .readAsStringSync();

    expect(
      _plain(saved) == _plain(generate(spec)),
      isTrue,
      reason: 'Run: dart run tool/generate_api.dart',
    );
  });
}
