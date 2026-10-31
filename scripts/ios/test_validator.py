"""Synthetic binary headers exercise validation; these are not build artifacts."""
import struct
import unittest
from validate_ipa import device_macho


def binary(platform=2, cpu=0x0100000C):
    return struct.pack("<8I", 0xFEEDFACF, cpu, 0, 2, 1, 24, 0, 0) + struct.pack("<6I", 0x32, 24, platform, 0, 0, 0)


class DeviceValidationTests(unittest.TestCase):
    def test_device(self):
        device_macho(binary())

    def test_arm64_simulator_is_rejected(self):
        with self.assertRaisesRegex(ValueError, "platform"):
            device_macho(binary(7))

    def test_macos_is_rejected(self):
        with self.assertRaises(ValueError):
            device_macho(binary(1))

    def test_wrong_architecture_is_rejected(self):
        with self.assertRaises(ValueError):
            device_macho(binary(cpu=0x01000007))

    def test_corrupt_command_is_rejected(self):
        data = bytearray(binary())
        struct.pack_into("<I", data, 36, 4000)
        with self.assertRaises(ValueError):
            device_macho(data)

    def test_fat_device_slices(self):
        data = binary()
        fat = struct.pack(">7I", 0xCAFEBABE, 1, 0x0100000C, 0, 28, len(data), 0) + data
        device_macho(fat)
        with self.assertRaises(ValueError):
            device_macho(fat[:28] + binary(7))


if __name__ == "__main__":
    unittest.main()
