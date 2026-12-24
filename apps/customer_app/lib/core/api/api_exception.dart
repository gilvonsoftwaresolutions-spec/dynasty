import 'generated/dynasty_api.g.dart';

/// Everything an API call can fail with.
sealed class ApiException implements Exception {
  const ApiException();
}

/// The server could not be reached: no internet, or it did not answer in time.
final class NetworkException extends ApiException {
  const NetworkException([this.cause]);

  final Object? cause;

  @override
  String toString() => 'NetworkException: $cause';
}

/// The server answered with an error, or with something unreadable.
final class ServerException extends ApiException {
  const ServerException(
    this.status, {
    this.code,
    this.message,
    this.details,
    this.retryAfter,
  });

  final int status;

  /// Null when the answer did not follow the contract.
  final ApiErrorCode? code;

  /// Written by the server for the user to read.
  final String? message;
  final Map<String, Object?>? details;
  final Duration? retryAfter;

  @override
  String toString() => 'ServerException: $status ${code?.wire ?? ''}';
}

/// Nobody is signed in, or the sign-in can no longer be renewed.
final class SessionExpiredException extends ApiException {
  const SessionExpiredException();

  @override
  String toString() => 'SessionExpiredException';
}

/// The app was built without a usable API address.
final class MissingApiAddressException extends ApiException {
  const MissingApiAddressException();

  @override
  String toString() => 'MissingApiAddressException';
}
