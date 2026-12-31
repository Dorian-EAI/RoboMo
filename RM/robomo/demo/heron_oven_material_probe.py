from __future__ import annotations

import argparse
import hashlib
import json
import pathlib
import sys

import bpy


def parse_args(argv=None):
    parser = argparse.ArgumentParser(description="HERON oven compiled material probe")
    parser.add_argument("--blend", required=True)
    parser.add_argument("--out", required=True)
    if argv is None:
        argv = sys.argv
        argv = argv[argv.index("--") + 1 :] if "--" in argv else []
    return parser.parse_args(argv)


def vector(socket):
    return [float(value) for value in socket.default_value]


def texture_details(node):
    image = node.image
    if image is None or not image.packed_file:
        raise ValueError("compiled base-color texture is not packed")
    uv_node = None
    for link in node.inputs["Vector"].links:
        if link.from_node.type == "UVMAP":
            uv_node = link.from_node
            break
    if uv_node is None:
        raise ValueError("compiled base-color texture has no UV Map node")
    uv_set = uv_node.uv_map
    if uv_set == "UVMap":
        index = 0
    elif uv_set.startswith("UVMap.") and uv_set[7:].isdigit():
        index = int(uv_set[7:])
    else:
        raise ValueError("unexpected Blender UV set: " + uv_set)
    return {
        "name": image.name,
        "width": int(image.size[0]),
        "height": int(image.size[1]),
        "sha256": hashlib.sha256(image.packed_file.data).hexdigest(),
        "uvSet": uv_set,
        "uvSetIndex": index,
    }


def main(argv=None):
    args = parse_args(argv)
    blend = pathlib.Path(args.blend).resolve()
    bpy.ops.wm.open_mainfile(filepath=str(blend))
    items = [
        item
        for item in bpy.context.scene.objects
        if item.name.startswith("V__") and item.type == "MESH" and not item.hide_render
    ]
    if not items:
        raise ValueError("compiled scene has no visible GLB visuals")
    users = {}
    materials = {}
    textures = {}
    for item in items:
        for slot in item.material_slots:
            material = slot.material
            if material is None:
                continue
            users.setdefault(material.name, []).append(item)
            if material.name in materials:
                continue
            nodes = material.node_tree.nodes if material.use_nodes else []
            principled = next((node for node in nodes if node.type == "BSDF_PRINCIPLED"), None)
            if principled is None:
                raise ValueError("material has no Principled BSDF: " + material.name)
            base_color = principled.inputs["Base Color"]
            base_color_linked = bool(base_color.links)
            texture = None
            if base_color.links:
                if len(base_color.links) != 1 or base_color.links[0].from_node.type != "TEX_IMAGE":
                    raise ValueError("unsupported base-color node chain: " + material.name)
                texture = texture_details(base_color.links[0].from_node)
                textures[texture["name"]] = texture
            alpha = float(principled.inputs["Alpha"].default_value)
            emission_color = vector(principled.inputs["Emission Color"])[:3]
            emission_strength = float(principled.inputs["Emission Strength"].default_value)
            materials[material.name] = {
                "name": material.name,
                "baseColor": [1.0, 1.0, 1.0] if base_color_linked else vector(base_color)[:3],
                "baseColorLinked": base_color_linked,
                "baseColorSocketDefault": vector(base_color)[:3],
                "metallic": float(principled.inputs["Metallic"].default_value),
                "roughness": float(principled.inputs["Roughness"].default_value),
                "ior": float(principled.inputs["IOR"].default_value),
                "opacity": alpha,
                "alphaMode": "BLEND"
                if alpha < 1.0 or material.blend_method == "BLEND"
                else "OPAQUE",
                "blendMethod": material.blend_method,
                "doubleSided": not material.use_backface_culling,
                "emissive": [value * emission_strength for value in emission_color],
                "emissionStrength": emission_strength,
                "texture": texture,
            }
    for name, material in materials.items():
        texture = material["texture"]
        material["useCount"] = len(users[name])
        material["uvSetPresentOnAllUsers"] = texture is None or all(
            texture["uvSet"] in item.data.attributes for item in users[name]
        )
    output = pathlib.Path(args.out).resolve()
    output.parent.mkdir(parents=True, exist_ok=True)
    output.write_text(
        json.dumps(
            {
                "schema": "robomo.heron-oven.materials/1.0",
                "visualOnly": True,
                "engineeringValidation": False,
                "sourceBlendSha256": hashlib.sha256(blend.read_bytes()).hexdigest(),
                "visibleMeshObjects": len(items),
                "materialSlots": sum(len(item.material_slots) for item in items),
                "materials": [materials[name] for name in sorted(materials)],
                "textures": [textures[name] for name in sorted(textures)],
            },
            indent=2,
        ),
        encoding="utf-8",
    )


if __name__ == "__main__":
    main()
