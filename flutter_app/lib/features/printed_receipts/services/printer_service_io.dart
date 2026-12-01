import 'dart:async';
import 'dart:io';

import 'package:flutter/foundation.dart';
import 'package:flutter_bluetooth_basic/flutter_bluetooth_basic.dart';
import 'package:matka_management/features/printed_receipts/data/printer_models.dart';
import 'package:matka_management/features/printed_receipts/services/printer_service_common.dart';
import 'package:permission_handler/permission_handler.dart';

class PrinterService {
  PrinterService() : _bluetoothManager = BluetoothManager.instance {
    _bluetoothStateSubscription ??= _bluetoothManager.state.listen((state) {
      if (state != BluetoothManager.CONNECTED) {
        _connectedBluetoothAddress = null;
      }
    });
  }

  final BluetoothManager _bluetoothManager;
  static bool _bluetoothPermissionsReady = false;
  static String? _connectedBluetoothAddress;
  static StreamSubscription<int?>? _bluetoothStateSubscription;

  /// Printers discovered from the printer settings screen.
  final Map<String, BluetoothDevice> _discoveredPrinters = {};

  /// Keeps Bluetooth submissions ordered across all service instances.
  static Future<void> _printQueue = Future<void>.value();

  Stream<List<DiscoveredBluetoothPrinter>> get bluetoothPrinters =>
      _bluetoothManager.scanResults.map((devices) {
        final result = <DiscoveredBluetoothPrinter>[];

        for (final device in devices) {
          final address = device.address?.trim();

          if (address == null || address.isEmpty) {
            continue;
          }

          final name = device.name?.trim().isNotEmpty == true
              ? device.name!.trim()
              : address;

          _discoveredPrinters[_normalizeAddress(address)] = device;

          result.add(
            DiscoveredBluetoothPrinter(
              name: name,
              address: address,
            ),
          );
        }

        return result;
      });

  Stream<bool> get isScanning => _bluetoothManager.isScanning;

  Future<void> _requestBluetoothPermissions() async {
    if (_bluetoothPermissionsReady) return;

    final statuses = await [
      Permission.bluetoothScan,
      Permission.bluetoothConnect,
      Permission.locationWhenInUse,
    ].request();

    final denied = statuses.values.any(
      (status) => status.isDenied || status.isPermanentlyDenied,
    );

    if (denied) {
      throw StateError(
        'Bluetooth permission denied. '
        'Please allow Bluetooth permission for Matka Management '
        'in Android settings.',
      );
    }

    _bluetoothPermissionsReady = true;
  }

  Future<void> startBluetoothScan() async {
    await _requestBluetoothPermissions();

    try {
      await _bluetoothManager.stopScan();
    } catch (_) {
      // Ignore if no scan is running.
    }

    await Future<void>.delayed(
      const Duration(milliseconds: 500),
    );

    await _bluetoothManager.startScan();
  }

  Future<void> stopBluetoothScan() async {
    final scanning = await _bluetoothManager.isScanning.first;
    if (!scanning) return;

    try {
      await _bluetoothManager.stopScan();
    } catch (_) {
      // Ignore scan-stop errors.
    }
  }

  Future<void> printBytes(
    PrinterConfiguration printer,
    List<int> bytes,
  ) async {
    if (bytes.isEmpty) {
      throw StateError(
        'Printer ticket is empty.',
      );
    }

    if (printer.isBluetooth) {
      await _queueBluetoothPrint(
        printer,
        bytes,
      );
      return;
    }

    await _printWifi(
      printer,
      bytes,
    );
  }

  /// Adds Bluetooth printing to a FIFO queue.
  ///
  /// This is important because every PrinterService uses the same
  /// BluetoothManager.instance.
  ///
  /// The Bluetooth plugin serializes the queued writes on its native worker.
  Future<void> _queueBluetoothPrint(
    PrinterConfiguration printer,
    List<int> bytes,
  ) async {
    final previous = _printQueue;

    final current = Completer<void>();

    _printQueue = current.future;

    try {
      // Wait for the previous receipt to completely finish.
      debugPrint('[PRINT] Waiting for print queue');
      try {
        await previous;
      } catch (_) {
        // A failed previous print must not block future prints.
      }

      await _printBluetooth(
        printer,
        bytes,
      );
    } finally {
      if (!current.isCompleted) {
        current.complete();
      }
    }
  }

  Future<void> _printBluetooth(
    PrinterConfiguration printer,
    List<int> bytes,
  ) async {
    await _requestBluetoothPermissions();

    final targetAddress = printer.address?.trim() ?? '';

    if (targetAddress.isEmpty) {
      throw StateError(
        'Bluetooth printer address is empty.',
      );
    }

    final normalizedTarget = _normalizeAddress(
      targetAddress,
    );

    final device = _discoveredPrinters[normalizedTarget];

    await stopBluetoothScan();

    if (_connectedBluetoothAddress == normalizedTarget) {
      debugPrint('[PRINT] Reusing Bluetooth connection');
    } else {
      // Normal printing uses the saved address directly; discovery belongs to
      // Printer Settings and is only used when its cached device is available.
      final bluetoothDevice = BluetoothDevice()
        ..name = device?.name ?? printer.name
        ..address = device?.address ?? targetAddress
        ..type = device?.type ?? 0
        ..connected = false;
      debugPrint('[PRINT] Starting Bluetooth connection');

      dynamic connectResult;

      try {
        connectResult =
            await _bluetoothManager.connect(bluetoothDevice).timeout(
                  const Duration(seconds: 10),
                );
      } on TimeoutException {
        throw StateError(
          'Bluetooth connection timed out.\n\n'
          'Printer: ${printer.name}\n'
          'Address: $targetAddress',
        );
      } catch (error) {
        throw StateError(
          'Bluetooth connection failed: $error',
        );
      }

      if (connectResult is bool && connectResult == false) {
        throw StateError(
          'Bluetooth connection was rejected by the printer.',
        );
      }
      _connectedBluetoothAddress = normalizedTarget;
      debugPrint('[PRINT] Bluetooth connection requested');
    }

    // The plugin queues connect and writeData on the same serial worker.
    try {
      debugPrint('[PRINT] Writing receipt bytes');
      await _bluetoothManager.writeData(bytes).timeout(
            const Duration(seconds: 10),
          );
      debugPrint('[PRINT] Receipt bytes queued');
    } on TimeoutException {
      _connectedBluetoothAddress = null;
      throw StateError(
        'Bluetooth printer accepted the connection '
        'but writing the receipt timed out.',
      );
    } catch (error) {
      _connectedBluetoothAddress = null;
      throw StateError(
        'Failed to send data to Bluetooth printer: $error',
      );
    }
  }

  String _normalizeAddress(String? address) {
    return (address ?? '').trim().toUpperCase().replaceAll('-', ':');
  }

  Future<void> _printWifi(
    PrinterConfiguration printer,
    List<int> bytes,
  ) async {
    final host = printer.host?.trim() ?? '';

    if (!_isValidHost(host) || printer.port < 1 || printer.port > 65535) {
      throw const FormatException(
        'Invalid IP/hostname or TCP port.',
      );
    }

    Socket? socket;

    try {
      socket = await Socket.connect(
        host,
        printer.port,
        timeout: const Duration(seconds: 8),
      );

      socket.add(bytes);

      await socket.flush().timeout(
            const Duration(seconds: 8),
          );
    } on SocketException catch (error) {
      throw StateError(
        'Wi-Fi connection failed: ${error.message}',
      );
    } on TimeoutException {
      throw StateError(
        'TCP timeout while contacting the printer.',
      );
    } finally {
      await socket?.close();
      socket?.destroy();
    }
  }

  bool _isValidHost(String host) {
    if (host.isEmpty || host.contains(RegExp(r'\s'))) {
      return false;
    }

    final ip = InternetAddress.tryParse(host);

    if (ip != null) {
      return true;
    }

    return RegExp(
      r'^[A-Za-z0-9][A-Za-z0-9.-]*$',
    ).hasMatch(host);
  }

  Future<void> dispose() async {
    // Keep the active connection warm so the next receipt can print promptly.
    try {
      await stopBluetoothScan();
    } catch (_) {}
  }
}
