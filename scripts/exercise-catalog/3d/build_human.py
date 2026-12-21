"""Build the catalogue's person with MPFB (MakeHuman for Blender) and save it.

  Blender -b --python build_human.py -- human.blend

Plain clothes: MakeHuman's casual suit (a T-shirt and slim trousers), with its
printed texture replaced by two flat colours, so nothing on the shirt (the
suit's own print shows MakeHuman's logo) and no denim."""
import sys

import bmesh
import bpy
from bl_ext.blender_org.mpfb.services.humanservice import HumanService
from bl_ext.blender_org.mpfb.services.targetservice import TargetService

out = sys.argv[sys.argv.index('--') + 1]
bpy.ops.wm.read_factory_settings(use_empty=True)

info = HumanService._create_default_human_info_dict()
info['phenotype'] = TargetService.get_default_macro_info_dict()
info['phenotype'].update(gender=0.0, age=0.5, muscle=0.6, weight=0.45, height=0.5, proportions=0.6)
info['phenotype']['race'] = {'asian': 0.1, 'caucasian': 0.8, 'african': 0.1}
info['rig'] = 'default'
info['eyes'] = 'high-poly/high-poly.mhclo'
info['eyebrows'] = 'eyebrow001/eyebrow001.mhclo'
info['eyelashes'] = 'eyelashes01/eyelashes01.mhclo'
info['hair'] = 'ponytail01/ponytail01.mhclo'
info['clothes'] = ['female_casualsuit01/female_casualsuit01.mhclo', 'shoes06/shoes06.mhclo']
info['skin_mhmat'] = 'young_caucasian_female/young_caucasian_female.mhmat'
info['skin_material_type'] = 'ENHANCED_SSS'
info['eyes_material_type'] = 'MAKESKIN'
settings = HumanService.get_default_deserialization_settings()
settings['subdiv_levels'] = 1
HumanService.deserialize_from_dict(info, settings)

SHIRT = (0.155, 0.202, 0.305)   # slate blue, linear (sRGB 110,124,150)
TROUSERS = (0.035, 0.038, 0.047)  # charcoal, linear

suit = [o for o in bpy.data.objects if 'casualsuit' in o.name][0]
# Mark the shirt: every loose part whose middle is above the waist.
bm = bmesh.new()
bm.from_mesh(suit.data)
bm.verts.ensure_lookup_table()
seen, top = set(), []
for v in bm.verts:
    if v.index in seen:
        continue
    part, stack = [], [v]
    seen.add(v.index)
    while stack:
        x = stack.pop()
        part.append(x)
        for e in x.link_edges:
            o = e.other_vert(x)
            if o.index not in seen:
                seen.add(o.index)
                stack.append(o)
    zmid = sum(p.co.z for p in part) / len(part)
    print('PART', len(part), round(zmid, 3))
    if zmid > 0.95:
        top += [p.index for p in part]
bm.free()
attr = suit.data.attributes.new('is_shirt', 'FLOAT', 'POINT')
vals = [0.0] * len(suit.data.vertices)
for i in top:
    vals[i] = 1.0
attr.data.foreach_set('value', vals)

for m in suit.data.materials:
    nt = m.node_tree
    bsdf = [n for n in nt.nodes if n.type == 'BSDF_PRINCIPLED'][0]
    for l in list(bsdf.inputs['Base Color'].links):
        nt.links.remove(l)
    a = nt.nodes.new('ShaderNodeAttribute')
    a.attribute_name = 'is_shirt'
    mix = nt.nodes.new('ShaderNodeMix')
    mix.data_type = 'RGBA'
    mix.inputs['A'].default_value = TROUSERS + (1.0,)
    mix.inputs['B'].default_value = SHIRT + (1.0,)
    nt.links.new(a.outputs['Fac'], mix.inputs['Factor'])
    nt.links.new(mix.outputs['Result'], bsdf.inputs['Base Color'])
    bsdf.inputs['Roughness'].default_value = 0.85
    print('MATERIAL', m.name, [n.type for n in nt.nodes])

bpy.ops.wm.save_as_mainfile(filepath=out)

# The sneakers come with socks that poke through the trouser hem: hide the
# sock above the shoe collar.
shoes = [o for o in bpy.data.objects if 'shoes06' in o.name][0]
zs = [(shoes.matrix_world @ v.co).z for v in shoes.data.vertices]
g = shoes.vertex_groups.new(name='sock_top')
g.add([v.index for v, z in zip(shoes.data.vertices, zs) if z > 0.105], 1.0, 'REPLACE')
mk = shoes.modifiers.new('Hide sock top', 'MASK')
mk.vertex_group = 'sock_top'
mk.invert_vertex_group = True
bpy.ops.wm.save_as_mainfile(filepath=out)
print('SAVED', [o.name for o in bpy.data.objects])
