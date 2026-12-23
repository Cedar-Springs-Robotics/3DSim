#!/usr/bin/env python3
"""
Generate a realistic, valid binary glTF 2.0 (.glb) sample FRC MAXSwerve CAD robot model.

Output: docs/assets/sample-maxswerve-cad.glb
Dimensions: ~0.76 m (X length) x 0.76 m (Z width) x 0.65 m (Y height)
Origin: Centered in X and Z, bottom resting at Y = 0.0, front facing +X (glTF Y-up).
"""

import argparse
import json
import math
import struct
import sys
from pathlib import Path
from typing import Dict, List, Optional, Tuple


Vec3 = Tuple[float, float, float]


class MeshBuilder:
    """Accumulates triangulated geometry grouped by material name."""

    def __init__(self) -> None:
        self.materials: List[Dict] = []
        self.material_index: Dict[str, int] = {}
        self.buckets: Dict[int, Dict[str, List]] = {}

    def add_material(
        self,
        name: str,
        rgba: Tuple[float, float, float, float],
        metallic: float = 0.5,
        roughness: float = 0.4,
        emissive: Tuple[float, float, float] = (0.0, 0.0, 0.0),
    ) -> int:
        idx = len(self.materials)
        mat: Dict = {
            "name": name,
            "pbrMetallicRoughness": {
                "baseColorFactor": [float(c) for c in rgba],
                "metallicFactor": float(metallic),
                "roughnessFactor": float(roughness),
            },
        }
        if any(e > 0.0 for e in emissive):
            mat["emissiveFactor"] = [float(e) for e in emissive]
        self.materials.append(mat)
        self.material_index[name] = idx
        self.buckets[idx] = {"positions": [], "normals": [], "indices": []}
        return idx

    def _bucket(self, mat_name: str) -> Dict[str, List]:
        return self.buckets[self.material_index[mat_name]]

    def add_quad(
        self,
        mat_name: str,
        v0: Vec3,
        v1: Vec3,
        v2: Vec3,
        v3: Vec3,
        normal: Vec3,
    ) -> None:
        b = self._bucket(mat_name)
        base = len(b["positions"])
        for v in (v0, v1, v2, v3):
            b["positions"].append(v)
            b["normals"].append(normal)
        b["indices"].extend([base, base + 1, base + 2, base, base + 2, base + 3])

    def add_box(
        self,
        mat_name: str,
        cx: float,
        cy: float,
        cz: float,
        sx: float,
        sy: float,
        sz: float,
        rot_z_deg: float = 0.0,
    ) -> None:
        """Add an axis-aligned box optionally rotated around Z (pitch in X-Y plane)."""
        hx, hy, hz = sx * 0.5, sy * 0.5, sz * 0.5
        rad = math.radians(rot_z_deg)
        c, s = math.cos(rad), math.sin(rad)

        def xform_p(x: float, y: float, z: float) -> Vec3:
            rx = x * c - y * s
            ry = x * s + y * c
            return (cx + rx, cy + ry, cz + z)

        def xform_n(nx: float, ny: float, nz: float) -> Vec3:
            rx = nx * c - ny * s
            ry = nx * s + ny * c
            return (rx, ry, nz)

        # 6 faces with CCW outward winding
        faces = [
            # +X
            ((hx, -hy, hz), (hx, -hy, -hz), (hx, hy, -hz), (hx, hy, hz), (1, 0, 0)),
            # -X
            ((-hx, -hy, -hz), (-hx, -hy, hz), (-hx, hy, hz), (-hx, hy, -hz), (-1, 0, 0)),
            # +Y
            ((-hx, hy, hz), (hx, hy, hz), (hx, hy, -hz), (-hx, hy, -hz), (0, 1, 0)),
            # -Y
            ((-hx, -hy, -hz), (hx, -hy, -hz), (hx, -hy, hz), (-hx, -hy, hz), (0, -1, 0)),
            # +Z
            ((-hx, -hy, hz), (hx, -hy, hz), (hx, hy, hz), (-hx, hy, hz), (0, 0, 1)),
            # -Z
            ((hx, -hy, -hz), (-hx, -hy, -hz), (-hx, hy, -hz), (hx, hy, -hz), (0, 0, -1)),
        ]
        for p0, p1, p2, p3, n in faces:
            self.add_quad(
                mat_name,
                xform_p(*p0),
                xform_p(*p1),
                xform_p(*p2),
                xform_p(*p3),
                xform_n(*n),
            )

    def add_cylinder_z(
        self,
        mat_name: str,
        cx: float,
        cy: float,
        cz: float,
        radius: float,
        length: float,
        segments: int = 20,
    ) -> None:
        """Add a horizontal cylinder aligned along the Z axis (e.g., intake roller)."""
        b = self._bucket(mat_name)
        hz = length * 0.5
        # Side wall
        for i in range(segments):
            a0 = 2.0 * math.pi * i / segments
            a1 = 2.0 * math.pi * (i + 1) / segments
            c0, s0 = math.cos(a0), math.sin(a0)
            c1, s1 = math.cos(a1), math.sin(a1)
            base = len(b["positions"])
            verts = [
                (cx + radius * c0, cy + radius * s0, cz + hz),
                (cx + radius * c1, cy + radius * s1, cz + hz),
                (cx + radius * c1, cy + radius * s1, cz - hz),
                (cx + radius * c0, cy + radius * s0, cz - hz),
            ]
            norms = [
                (c0, s0, 0.0),
                (c1, s1, 0.0),
                (c1, s1, 0.0),
                (c0, s0, 0.0),
            ]
            b["positions"].extend(verts)
            b["normals"].extend(norms)
            b["indices"].extend([base, base + 1, base + 2, base, base + 2, base + 3])

        # End caps (+Z and -Z)
        for sign in (1.0, -1.0):
            z = cz + sign * hz
            n = (0.0, 0.0, sign)
            center_idx = len(b["positions"])
            b["positions"].append((cx, cy, z))
            b["normals"].append(n)
            ring_start = len(b["positions"])
            for i in range(segments):
                a = 2.0 * math.pi * i / segments
                b["positions"].append((cx + radius * math.cos(a), cy + radius * math.sin(a), z))
                b["normals"].append(n)
            for i in range(segments):
                nxt = (i + 1) % segments
                if sign > 0:
                    b["indices"].extend([center_idx, ring_start + i, ring_start + nxt])
                else:
                    b["indices"].extend([center_idx, ring_start + nxt, ring_start + i])

    def build_glb(self, name: str = "SampleMAXSwerveCAD") -> bytes:
        bin_data = bytearray()
        buffer_views: List[Dict] = []
        accessors: List[Dict] = []
        primitives: List[Dict] = []

        def pad4(buf: bytearray) -> None:
            rem = len(buf) % 4
            if rem:
                buf.extend(b"\x00" * (4 - rem))

        for mat_idx, bucket in self.buckets.items():
            positions: List[Vec3] = bucket["positions"]
            normals: List[Vec3] = bucket["normals"]
            indices: List[int] = bucket["indices"]
            if not positions or not indices:
                continue

            # Positions bufferView + accessor
            pad4(bin_data)
            pos_offset = len(bin_data)
            min_p = [min(p[k] for p in positions) for k in range(3)]
            max_p = [max(p[k] for p in positions) for k in range(3)]
            for p in positions:
                bin_data.extend(struct.pack("<fff", p[0], p[1], p[2]))
            pos_len = len(bin_data) - pos_offset
            pos_bv = len(buffer_views)
            buffer_views.append(
                {"buffer": 0, "byteOffset": pos_offset, "byteLength": pos_len, "target": 34962}
            )
            pos_acc = len(accessors)
            accessors.append(
                {
                    "bufferView": pos_bv,
                    "componentType": 5126,  # FLOAT
                    "count": len(positions),
                    "type": "VEC3",
                    "min": [round(v, 6) for v in min_p],
                    "max": [round(v, 6) for v in max_p],
                }
            )

            # Normals bufferView + accessor
            pad4(bin_data)
            nrm_offset = len(bin_data)
            for n in normals:
                mag = math.sqrt(n[0] * n[0] + n[1] * n[1] + n[2] * n[2]) or 1.0
                bin_data.extend(struct.pack("<fff", n[0] / mag, n[1] / mag, n[2] / mag))
            nrm_len = len(bin_data) - nrm_offset
            nrm_bv = len(buffer_views)
            buffer_views.append(
                {"buffer": 0, "byteOffset": nrm_offset, "byteLength": nrm_len, "target": 34962}
            )
            nrm_acc = len(accessors)
            accessors.append(
                {
                    "bufferView": nrm_bv,
                    "componentType": 5126,  # FLOAT
                    "count": len(normals),
                    "type": "VEC3",
                }
            )

            # Indices bufferView + accessor
            pad4(bin_data)
            idx_offset = len(bin_data)
            use_u32 = len(positions) > 65535
            fmt = "<I" if use_u32 else "<H"
            comp_type = 5125 if use_u32 else 5123
            for i in indices:
                bin_data.extend(struct.pack(fmt, i))
            idx_len = len(bin_data) - idx_offset
            idx_bv = len(buffer_views)
            buffer_views.append(
                {"buffer": 0, "byteOffset": idx_offset, "byteLength": idx_len, "target": 34963}
            )
            idx_acc = len(accessors)
            accessors.append(
                {
                    "bufferView": idx_bv,
                    "componentType": comp_type,
                    "count": len(indices),
                    "type": "SCALAR",
                    "min": [min(indices)],
                    "max": [max(indices)],
                }
            )

            primitives.append(
                {
                    "attributes": {"POSITION": pos_acc, "NORMAL": nrm_acc},
                    "indices": idx_acc,
                    "material": mat_idx,
                    "mode": 4,  # TRIANGLES
                }
            )

        pad4(bin_data)

        gltf = {
            "asset": {
                "version": "2.0",
                "generator": "FRC-SIM scripts/generate_sample_glb.py",
            },
            "scene": 0,
            "scenes": [{"name": "RobotScene", "nodes": [0]}],
            "nodes": [{"name": name, "mesh": 0}],
            "meshes": [{"name": name, "primitives": primitives}],
            "materials": self.materials,
            "buffers": [{"byteLength": len(bin_data)}],
            "bufferViews": buffer_views,
            "accessors": accessors,
        }

        json_bytes = json.dumps(gltf, separators=(",", ":")).encode("utf-8")
        json_pad = (4 - (len(json_bytes) % 4)) % 4
        json_bytes += b" " * json_pad

        total_length = 12 + 8 + len(json_bytes) + 8 + len(bin_data)
        header = struct.pack("<4sII", b"glTF", 2, total_length)
        json_chunk = struct.pack("<II", len(json_bytes), 0x4E4F534A) + json_bytes
        bin_chunk = struct.pack("<II", len(bin_data), 0x004E4942) + bytes(bin_data)
        return header + json_chunk + bin_chunk


def build_sample_robot() -> bytes:
    """
    Construct a custom FRC competition MAXSwerve robot CAD assembly:
    - Footprint: 0.76 m x 0.76 m (X in [-0.38, +0.38], Z in [-0.38, +0.38])
    - Height: 0.65 m (Y in [0.00, 0.65]), front facing +X
    - Distinct anodized gold & titanium livery + cobalt bumpers + orange intake + lime vision pod
    """
    m = MeshBuilder()

    # Custom metallic-roughness PBR materials (visually distinct from default sim robot)
    m.add_material("AnodizedGold", (0.94, 0.72, 0.14, 1.0), metallic=0.88, roughness=0.22)
    m.add_material("TitaniumChassis", (0.28, 0.32, 0.38, 1.0), metallic=0.85, roughness=0.30)
    m.add_material("BrushedAluminum", (0.76, 0.80, 0.85, 1.0), metallic=0.82, roughness=0.28)
    m.add_material("CobaltBumper", (0.10, 0.25, 0.62, 1.0), metallic=0.22, roughness=0.52)
    m.add_material("BumperStripeWhite", (0.96, 0.97, 0.99, 1.0), metallic=0.05, roughness=0.45)
    m.add_material("IntakeOrange", (0.96, 0.42, 0.08, 1.0), metallic=0.35, roughness=0.38)
    m.add_material("AccentCyan", (0.06, 0.78, 0.92, 1.0), metallic=0.45, roughness=0.28, emissive=(0.02, 0.18, 0.24))
    m.add_material("CarbonDark", (0.10, 0.11, 0.13, 1.0), metallic=0.20, roughness=0.65)
    m.add_material("VisionLime", (0.20, 0.95, 0.28, 1.0), metallic=0.15, roughness=0.25, emissive=(0.12, 0.55, 0.15))

    # 1. Ground reference contact skids (ensure exact bottom Y = 0.0 while leaving swerve wheel corners open)
    for sx in (-0.18, 0.18):
        for sz in (-0.22, 0.22):
            m.add_box("CarbonDark", sx, 0.015, sz, 0.10, 0.03, 0.05)

    # 2. Main Titanium Bellypan & Frame Perimeter (0.64 m x 0.64 m core, y = 0.03..0.11)
    m.add_box("TitaniumChassis", 0.0, 0.06, 0.0, 0.60, 0.06, 0.60)
    # Recessed swerve corner mounting plates
    for cx in (-0.27, 0.27):
        for cz in (-0.27, 0.27):
            m.add_box("BrushedAluminum", cx, 0.105, cz, 0.13, 0.02, 0.13)

    # 3. Full-Perimeter Cobalt FRC Bumpers (0.76 m x 0.76 m outer footprint, y = 0.055..0.185)
    # Front (+X) bumper (with intake pass-through cutout on top edge)
    m.add_box("CobaltBumper", 0.34, 0.115, 0.0, 0.08, 0.12, 0.76)
    # Rear (-X) bumper
    m.add_box("CobaltBumper", -0.34, 0.115, 0.0, 0.08, 0.12, 0.76)
    # Left (-Z) and Right (+Z) side bumpers
    m.add_box("CobaltBumper", 0.0, 0.115, -0.34, 0.60, 0.12, 0.08)
    m.add_box("CobaltBumper", 0.0, 0.115, 0.34, 0.60, 0.12, 0.08)

    # Crisp white racing stripes & anodized gold corner guards on bumpers
    m.add_box("BumperStripeWhite", 0.381, 0.115, 0.0, 0.004, 0.032, 0.56)
    m.add_box("BumperStripeWhite", -0.381, 0.115, 0.0, 0.004, 0.032, 0.56)
    m.add_box("BumperStripeWhite", 0.0, 0.115, -0.381, 0.52, 0.032, 0.004)
    m.add_box("BumperStripeWhite", 0.0, 0.115, 0.381, 0.52, 0.032, 0.004)
    for cx in (-0.365, 0.365):
        for cz in (-0.365, 0.365):
            m.add_box("AnodizedGold", cx, 0.115, cz, 0.035, 0.13, 0.035)

    # Forward direction chevron on front bumper top (+X)
    m.add_box("AccentCyan", 0.34, 0.18, 0.0, 0.05, 0.012, 0.16)

    # 4. Electronics Bay (Battery, PDH, roboRIO mounted on bellypan)
    m.add_box("CarbonDark", -0.15, 0.165, 0.0, 0.18, 0.15, 0.14)  # 12V SLA Battery
    m.add_box("IntakeOrange", -0.15, 0.242, 0.0, 0.19, 0.012, 0.04)  # Battery strap
    m.add_box("BrushedAluminum", 0.02, 0.115, -0.14, 0.14, 0.045, 0.11)  # roboRIO
    m.add_box("TitaniumChassis", 0.02, 0.115, 0.14, 0.16, 0.045, 0.12)  # REV PDH

    # 5. Anodized Gold Twin-Column Elevator / Superstructure Tower (rises to Y = 0.65 m)
    for sz in (-0.21, 0.21):
        # Vertical main rails
        m.add_box("AnodizedGold", -0.02, 0.365, sz, 0.05, 0.54, 0.05)
        # Rear diagonal structural struts
        m.add_box("TitaniumChassis", -0.16, 0.30, sz, 0.032, 0.42, 0.032, rot_z_deg=-34.0)
        # Side gusset plates
        m.add_box("AnodizedGold", -0.05, 0.16, sz, 0.16, 0.09, 0.02)

    # Tower crossbeams (mid & top)
    m.add_box("AnodizedGold", -0.02, 0.625, 0.0, 0.055, 0.05, 0.47)  # Top crossbar (max Y = 0.650)
    m.add_box("BrushedAluminum", -0.02, 0.41, 0.0, 0.04, 0.04, 0.42)  # Mid carriage bar
    m.add_box("AccentCyan", -0.02, 0.625, 0.0, 0.06, 0.016, 0.30)  # Cyan LED telemetry bar

    # 6. Articulated Scoring Arm & End-Effector (angled forward toward +X)
    for sz in (-0.13, 0.13):
        m.add_box("BrushedAluminum", 0.13, 0.44, sz, 0.32, 0.04, 0.028, rot_z_deg=22.0)
    # Wrist / Shooter-Scorer hood at tip of arm
    m.add_box("AnodizedGold", 0.25, 0.50, 0.0, 0.14, 0.07, 0.30, rot_z_deg=18.0)
    m.add_cylinder_z("IntakeOrange", 0.29, 0.47, 0.0, 0.032, 0.25, segments=18)

    # 7. Front Over-the-Bumper Roller Intake (+X nose)
    for sz in (-0.24, 0.24):
        m.add_box("AnodizedGold", 0.25, 0.24, sz, 0.20, 0.04, 0.025, rot_z_deg=-25.0)
    m.add_cylinder_z("IntakeOrange", 0.32, 0.22, 0.0, 0.036, 0.46, segments=20)
    m.add_cylinder_z("CarbonDark", 0.32, 0.22, 0.0, 0.014, 0.50, segments=12)  # Hex shaft

    # 8. Vision Turret / Limelight Camera Pod on top-rear of tower (max Y <= 0.65)
    m.add_box("CarbonDark", 0.02, 0.57, 0.0, 0.08, 0.055, 0.12)
    m.add_box("VisionLime", 0.062, 0.57, 0.0, 0.008, 0.032, 0.075)  # Glowing lime LED ring

    return m.build_glb("SampleMAXSwerveCAD")


def verify_glb(path: Path) -> None:
    data = path.read_bytes()
    file_len = len(data)
    if file_len < 28:
        raise ValueError(f"File too small to be a valid GLB ({file_len} bytes < 28)")

    magic, version, total_len = struct.unpack_from("<4sII", data, 0)
    if magic != b"glTF":
        raise ValueError(f"Bad GLB magic: {magic!r}")
    if version != 2:
        raise ValueError(f"Expected glTF version 2, got {version}")
    if total_len != file_len:
        raise ValueError(f"Length mismatch: header={total_len}, actual={file_len}")

    if file_len < 20:
        raise ValueError("Truncated GLB: missing JSON chunk header")
    json_len, json_type = struct.unpack_from("<II", data, 12)
    if json_type != 0x4E4F534A:
        raise ValueError(f"First chunk is not JSON (type=0x{json_type:08X})")
    if json_len % 4 != 0:
        raise ValueError(f"JSON chunk length is not 4-byte aligned ({json_len})")

    bin_header_off = 20 + json_len
    if bin_header_off + 8 > file_len:
        raise ValueError(
            f"Truncated GLB: JSON chunk ({json_len} bytes) leaves insufficient bytes for BIN header (file={file_len})"
        )

    gltf = json.loads(data[20:bin_header_off].decode("utf-8"))

    bin_len, bin_type = struct.unpack_from("<II", data, bin_header_off)
    if bin_type != 0x004E4942:
        raise ValueError(f"Second chunk is not BIN (type=0x{bin_type:08X})")
    if bin_len % 4 != 0:
        raise ValueError(f"BIN chunk length is not 4-byte aligned ({bin_len})")
    if bin_header_off + 8 + bin_len != file_len:
        raise ValueError(
            f"BIN chunk length mismatch: expected end={bin_header_off + 8 + bin_len}, actual={file_len}"
        )

    buffers = gltf.get("buffers")
    if not isinstance(buffers, list) or not buffers or not isinstance(buffers[0], dict):
        raise ValueError("glTF JSON missing required buffers[0] entry")
    buf_byte_length = buffers[0].get("byteLength")
    if buf_byte_length != bin_len:
        raise ValueError(
            f"buffers[0].byteLength ({buf_byte_length}) does not match BIN chunk length ({bin_len})"
        )

    meshes = gltf.get("meshes")
    accessors = gltf.get("accessors")
    materials = gltf.get("materials", [])
    if not isinstance(meshes, list) or not meshes or not meshes[0].get("primitives"):
        raise ValueError("glTF JSON missing meshes[0].primitives")
    if not isinstance(accessors, list) or not accessors:
        raise ValueError("glTF JSON missing accessors")

    # Compute overall bounding box across all POSITION accessors
    mins = [float("inf")] * 3
    maxs = [float("-inf")] * 3
    total_verts = 0
    total_tris = 0
    for prim in meshes[0]["primitives"]:
        pos_acc = accessors[prim["attributes"]["POSITION"]]
        idx_acc = accessors[prim["indices"]]
        total_verts += pos_acc["count"]
        total_tris += idx_acc["count"] // 3
        for k in range(3):
            mins[k] = min(mins[k], pos_acc["min"][k])
            maxs[k] = max(maxs[k], pos_acc["max"][k])

    size = [maxs[k] - mins[k] for k in range(3)]
    print(f"Verified GLB: {path}")
    print(
        f"  Size: {file_len:,} bytes | Materials: {len(materials)} | Primitives: {len(meshes[0]['primitives'])}"
    )
    print(f"  Vertices: {total_verts:,} | Triangles: {total_tris:,}")
    print(f"  Bounds min: ({mins[0]:.3f}, {mins[1]:.3f}, {mins[2]:.3f}) m")
    print(f"  Bounds max: ({maxs[0]:.3f}, {maxs[1]:.3f}, {maxs[2]:.3f}) m")
    print(f"  Dimensions: X={size[0]:.3f} m, Y={size[1]:.3f} m, Z={size[2]:.3f} m")
    if abs(mins[1]) >= 1e-4:
        raise ValueError(f"Expected bottom at y=0, got {mins[1]}")


def build_arg_parser(default_output: Path) -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(
        description="Generate or verify a binary glTF 2.0 (.glb) sample FRC MAXSwerve CAD robot model."
    )
    parser.add_argument(
        "--check",
        action="store_true",
        help="Verify an existing .glb file without regenerating it.",
    )
    parser.add_argument(
        "-o",
        "--output",
        type=Path,
        default=None,
        help=f"Output/target .glb file path (default: {default_output}).",
    )
    parser.add_argument(
        "path",
        nargs="?",
        type=Path,
        default=None,
        help="Optional positional path to the .glb file (equivalent to --output).",
    )
    return parser


def main(argv: Optional[List[str]] = None) -> int:
    repo_root = Path(__file__).resolve().parent.parent
    default_output = repo_root / "docs" / "assets" / "sample-maxswerve-cad.glb"
    parser = build_arg_parser(default_output)
    parsed = parser.parse_args(argv)

    if parsed.output is not None and parsed.path is not None:
        parser.error("Specify either --output or a positional path, not both.")

    out_path = parsed.output or parsed.path or default_output

    if parsed.check:
        if not out_path.exists():
            print(f"ERROR: GLB file not found: {out_path}", file=sys.stderr)
            return 1
        try:
            verify_glb(out_path)
        except (ValueError, KeyError, IndexError, UnicodeDecodeError, json.JSONDecodeError) as exc:
            print(f"ERROR: GLB verification failed for {out_path}: {exc}", file=sys.stderr)
            return 1
        return 0

    out_path.parent.mkdir(parents=True, exist_ok=True)
    glb_bytes = build_sample_robot()
    out_path.write_bytes(glb_bytes)
    verify_glb(out_path)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
