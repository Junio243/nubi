# SPDX-License-Identifier: Apache-2.0
"""Build the little observatory used by Nubi Home. Blender 5, no add-ons.
blender -b --factory-startup --python scripts/cloud_office.py -- /path/to/output
The .blend keeps editable objects. Only the grouped GLB is needed at runtime.
"""
import bpy
import math
import random
import sys
from pathlib import Path
from mathutils import Vector

cos, sin, pi = math.cos, math.sin, math.pi
rng = random.Random(73)
out = Path(sys.argv[sys.argv.index("--")+1])
out.mkdir(exist_ok=True, parents=True)
bpy.ops.wm.read_factory_settings(use_empty=True)
scene = bpy.context.scene
colors = {
    "BlushPlaster":"deb2bc", "Baseboard":"aa687e", "PinkCarpet":"c994a6",
    "Oak":"da9862", "Honey":"f0b780", "Bark":"9f5e43", "OakInside":"c38256",
    "WoodEdge":"f7c998", "Paper":"fff2ce", "Gold":"f2ab38", "Brass":"b46e27",
    "Orchid":"c48ad5", "Lilac":"d5afe6", "Plum":"925498", "Apricot":"f09882",
    "Ivory":"ffe5d7", "Leaf":"658b36", "Lime":"a1b850", "Ivy":"49692a",
    "CloudBulb":"fff2bd","StarBulb":"ffd277","Sky":"b6caff","Ceramic":"ffdec8",
    "Mist":"ffe2e9","Cocoa":"613926","Lens":"463153","Blossom":"eba8dc",
    "Violet":"9567ba", "Lavender":"c89bdb","Seat":"b47ab9", "Piping":"dcafe5",
    "Teal":"83b7aa", "Coaster":"c387bb", "Satin":"e7c5e9",
}
def linear(c):
    v = int(c,16)/255
    return ((v+.055)/1.055)**2.4 if v>.04045 else v/12.92

materials = {}
for name, color in colors.items():
    rgba = tuple(linear(color[i:i+2]) for i in (0,2,4))+(1,)
    material = bpy.data.materials.new(name)
    material.diffuse_color = rgba
    material.use_nodes = True
    shader = material.node_tree.nodes.get("Principled BSDF")
    shader.inputs["Base Color"].default_value = rgba
    shader.inputs["Roughness"].default_value = .78
    if name in ("Brass", "Gold", "Lens", "Ceramic"):
        shader.inputs["Roughness"].default_value = .26
        shader.inputs["Metallic"].default_value = .04 if name == "Ceramic" else .35
    if name in ("CloudBulb","StarBulb","Sky"):
        shader.inputs["Emission Color"].default_value = rgba
        shader.inputs["Emission Strength"].default_value = .74
    materials[name] = material

# Stage coordinates (right, up, toward viewer) map directly to the GLB.
def pt(p):
    return Vector((p[0], -p[2], p[1]))

section = "Office"
def finish(m, name, smooth=True, bevel=0):
    o = bpy.context.object
    o.name = section + " · " + name
    o.data.materials.append(materials[m])
    if smooth and o.type == "MESH":
        for p in o.data.polygons:
            p.use_smooth = True
    if bevel:
        mod = o.modifiers.new("Soft edges","BEVEL")
        mod.width, mod.segments = bevel, 3
        mod.harden_normals = True
        o.modifiers.new("Weighted normals","WEIGHTED_NORMAL")
    return o

def box(loc, size, m, bevel=.02, tilt=0):
    bpy.ops.mesh.primitive_cube_add(size=1,location=pt(loc))
    o = bpy.context.object
    for v in o.data.vertices:
        v.co = v.co * Vector((size[0],size[2],size[1]))
    o.rotation_euler.y = -tilt
    return finish(m,"panel",False,min(bevel,min(size)*.46))

def ball(loc, size, m, tilt=0, seg=16):
    bpy.ops.mesh.primitive_uv_sphere_add(segments=seg,ring_count=max(6,seg//2),location=pt(loc))
    o = bpy.context.object
    o.scale = (size[0],size[2],size[1])
    o.rotation_euler.y = -tilt
    return finish(m,"soft form")

def rod(a, b, r, m, end=None, bevel=0, seg=20):
    vec=pt(b)-pt(a)
    bpy.ops.mesh.primitive_cone_add(vertices=seg,radius1=r,radius2=end if end!=None else r,
        depth=vec.length,location=(pt(a)+pt(b))*.5)
    bpy.context.object.rotation_euler = vec.to_track_quat("Z","Y").to_euler()
    return finish(m,"turned",False,bevel)

def ring(loc,r,t,m,front=False):
    bpy.ops.mesh.primitive_torus_add(major_radius=r,minor_radius=t,
        major_segments=96 if r>.4 else 32,minor_segments=10,location=pt(loc))
    bpy.context.object.rotation_euler.x = pi/2 if front else 0
    return finish(m,"rim")

def line(points, radius, m, closed=False):
    data = bpy.data.curves.new("Cord", type="CURVE")
    data.dimensions="3D"
    data.bevel_depth=radius
    data.bevel_resolution=3
    data.resolution_u=5
    curve = data.splines.new("POLY")
    curve.points.add(len(points)-1)
    for vertex,p in zip(curve.points,points):
        vertex.co=(*pt(p),1)
    curve.use_cyclic_u=closed
    o = bpy.data.objects.new(section+" · trim",data)
    scene.collection.objects.link(o)
    data.materials.append(materials[m])
    return o

def star(x,y,z,r):
    rod((x,y,z),(x,3.4,z),.006,"Gold")
    p = [(x+cos(pi/2+i*pi/5)*r*(.56 if i%2 else 1),
          y+sin(pi/2+i*pi/5)*r*(.56 if i%2 else 1)) for i in range(10)]
    mesh = bpy.data.meshes.new("Star")
    faces = [tuple(reversed(range(10))),tuple(range(10,20))]
    faces.extend((i,(i+1)%10,(i+1)%10+10,i+10) for i in range(10))
    mesh.from_pydata([pt((a,b,z+dz)) for dz in (-.026,.026) for a,b in p],[],faces)
    o=bpy.data.objects.new(section+" · star",mesh)
    scene.collection.objects.link(o)
    bpy.context.view_layer.objects.active=o
    finish("StarBulb","star",True,.018)
    ball((x,y+r-.01,z),(.017,.024,.017),"Gold")

# Sunlit porthole, bevels, and hanging star mobile
section = "Window"
box((0,1.36,-1.60),(13,6,.15),"BlushPlaster")
box((0,.03,-1.45),(13,.12,.12),"Baseboard")
box((0,-.105,.2),(13,.09,6),"PinkCarpet")
cx,cy = .61,1.84
rod((cx,cy,-1.471),(cx,cy,-1.433),1.095,"Sky",seg=120)
for z,r,t,m in [(-1.47,1.166,.12,"Bark"),(-1.385,1.145,.117,"Oak"),
               (-1.305,1.085,.045,"WoodEdge"),(-1.317,1.212,.023,"Honey"),
               (-1.316,1.045,.016,"Gold")]:
    ring((cx,cy,z),r,t,m,True)
for args in [(-1.01,2.024,-.76,.137),(1.89,1.988,-.75,.119),(2.23,2.245,-.85,.14),
             (2.82,1.94,-1.02,.095),(-3.18,2.02,-.47,.12)]:
    star(*args)

# Open bookcase with concentric bentwood arches
section="Library"
bx=-2.13
box((bx,1.1,-1.33),(1.99,2.20,.12),"OakInside",.046)
box((bx,.25,-.99),(2.04,.68,.77),"Oak",.064)
for x in (bx-.97,bx+.97):
    box((x,1.12,-.975),(.144,2.2,.79),"Oak",.05)
for y in (.665,1.428,2.195):
    box((bx,y,-.94),(2.09,.102,.86),"Honey",.031)
    box((bx,y-.013,-.52),(2.044,.039,.044),"Oak",.01)
for x,y,r in [(bx,2.118,.655),(bx-.56,2.03,.428),(bx+.56,2.03,.428)]:
    line([(x+r*cos(i*pi/36), y+r*sin(i*pi/36),-.59) for i in range(37)],.081,"Honey")
for i in range(13):
    x = bx-.787+i*.13
    h = rng.uniform(.39,.665)
    tilt = -.20 if i>10 else 0
    m = ["Orchid","Plum","Lilac","Apricot","Lavender","Paper","Violet","Satin"][i%8]
    box((x,1.48+h/2,-.93),(.12,h,.494),m,.017,tilt)
    for v in [.075,h-.078]:
        box((x-(v-h/2)*sin(tilt),1.48+v,-.681),(.096,.011,.012),"WoodEdge",.003,tilt)
for n,m in enumerate(["Violet","Apricot","Orchid"]):
    box((-2.79,.767+n*.103,-.89),(.35,.096,.4),m)
for x,y,z,s in [(-2.24,2.9,-.456,.87),(-2.47,2.56,-.54,.95),(-2.035,2.61,-.485,.86)]:
    pts=[]
    for i in range(12):
        a=x+.08*sin(i*.75+x*7)
        b=y-i*.091
        pts.append((a,b,z+.02*sin(i)))
        side=(-1)**i
        length=s*(1-i/21)
        ball((a+.06*side*length,b-.057,z+.015),(.077*length,.132*length,.039),
             ["Ivy","Leaf","Lime"][i%3],side*.665)
        line([(a,b,z+.042),(a+.097*side*length,b-.113*length,z+.047)],.004,"Lime")
    line(pts,.011,"Leaf")
# Sweet little reading lamp and sleeping cloud figurine
section="Cloud light"
x=-2.255
rod((x,.713,-.77),(x,.768,-.77),.186,"Gold",bevel=.014,seg=32)
rod((x,.744,-.77),(x,.995,-.77),.031,"Brass")
for dx,y,r in [(-.135,.965,.126),(.01,1.048,.155),(.148,.97,.123)]:
    ball((x+dx,y,-.762),(r,r,.14),"CloudBulb",seg=24)
box((x,.922,-.762),(.47,.156,.237),"CloudBulb",.075)
for dx,y,r in [(-.109,.825,.086),(.0,.874,.121),(.115,.828,.084)]:
    ball((-1.585+dx,y,-.795),(r,r,.131),"Ivory",seg=20)
for side in (-1,1):
    ball((-1.585+side*.07,.843,-.672),(.017,.013,.012),"Cocoa")
    ball((-1.585+side*.111,.815,-.665),(.032,.018,.009),"Apricot")
line([(-1.585+.022*cos(i*pi/10),.838-.016*sin(i*pi/10),-.667) for i in range(11)],.006,"Cocoa")
# Round writing table and vignette
section="Desk"
tx,tz=2.062,-.176
rod((tx,.406,tz),(tx,.562,tz),1.082,"Honey",bevel=.046,seg=72)
rod((tx,.368,tz),(tx,.431,tz),1.025,"Oak",bevel=.014,seg=72)
ring((tx,.463,tz),1.079,.006,"WoodEdge")
for step in range(4):
    x,z=cos(.81+step*pi/2),sin(.81+step*pi/2)
    rod((tx+x*.96,-.199,tz+z*.96),(tx+x*.79,.423,tz+z*.79),.074,"Oak",.105,.013)
# Journal with page edges, binding and bookmark.
for y,m in [(.582,"Violet"),(.638,"Paper"),(.691,"Violet")]:
    box((1.536,y,.31),(.622,.03 if m!="Paper" else .093,.424),m,.017)
box((1.253,.634,.31),(.059,.138,.424),"Lavender",.026)
for k in range(3):
    box((1.566,.612+k*.022,.521),(.543,.003,.004),"WoodEdge",.001)
box((1.768,.641,.306),(.037,.143,.439),"Lilac",.011)
for dx,z,sz in [(-.059,.32,.045),(.0,.293,.063),(.062,.32,.045)]:
    ball((1.489+dx,.711,z),(sz,.007,sz),"Ivory")
# Morning tea and scalloped felt coaster
section="Tea"
x,z=2.192,.326
for i in range(12):
    a=i*pi/6
    ball((x+.199*cos(a),.591,z+.199*sin(a)),(.084,.036,.082),"Coaster")
rod((x,.561,z),(x,.612,z),.188,"Piping",seg=36)
rod((x,.607,z),(x,.954,z),.179,"Ceramic",.199,.017,48)
ring((x,.95,z),.189,.012,"Paper")
rod((x,.951,z),(x,.955,z),.177,"Cocoa",seg=48)
ring((x+.204,.796,z),.087,.031,"Ceramic",True)
line([(x-.031+.099*cos(t),.769+.063*sin(t),z+.186) for t in [i*pi/22 for i in range(44)]],.008,"Violet",True)
for dx,y,r in [(-.085,.779,.032),(-.039,.795,.048),(.009,.778,.031)]:
    ball((x+dx,y,z+.188),(r,r,.009),"Orchid")
# Pot of violets
section="Violets"
x,z=1.827,-.566
rod((x,.565,z),(x,.875,z),.163,"Ceramic",.206,.027,32)
ring((x,.876,z),.197,.022,"Ivory")
rod((x,.877,z),(x,.879,z),.179,"Bark",seg=28)
for i in range(12):
    a=i*2.4
    s=sin(a)
    ball((x+.168*cos(a),.965,z+.151*s),(.056,.154,.056),["Leaf","Lime","Ivy"][i%3],-cos(a)*.92)
for i in range(9):
    a=i*2.4
    xx,y,zz=x+.219*cos(a),1.174-.103*sin(a)+rng.random()*.133,z+.192*sin(a)
    rod((x,.83,z),(xx,y,zz),.009,"Leaf")
    for j in range(5):
        k=j*2*pi/5+a
        ball((xx+.048*cos(k),y+.048*sin(k),zz),(.041,.038,.029),["Violet","Lavender","Blossom"][i%3],seg=12)
    ball((xx,y,zz+.03),(.027,.027,.02),"StarBulb",seg=12)
# Brass telescope with three turned wooden legs
section="Telescope"
x,y,z=2.447,1.357,-.405
for i in range(3):
    a=i*2*pi/3+.26
    leg=(x+.347*cos(a),.567,z+.347*sin(a))
    rod(leg,(x,y,z),.031,"Bark",.049,.009)
    ball(leg,(.032,.036,.032),"Gold")
ball((x,y,z),(.087,.092,.084),"Brass")
rod((x,y,z),(x,y+.136,z),.042,"Gold")
def axis(d):
    return (x+d*.866,y+.132-d*.404,z-d*.294)
for a,b,r,t,m in [(-.42,-.344,.138,.142,"Gold"),(-.345,-.038,.131,.126,"Lavender"),
              (-.053,.018,.135,.133,"Gold"),(.019,.269,.102,.091,"Orchid"),
              (.261,.309,.095,.093,"Gold"),(.295,.397,.056,.046,"Brass"),
              (.386,.424,.059,.059,"Gold"),(-.427,-.417,.109,.109,"Lens")]:
    rod(axis(a),axis(b),r,m,t,.009,32)

# Deep seat with gathered stitched channels. No flat image planes.
section="Pillow"
px,pz=-.175,.151
bpy.ops.mesh.primitive_uv_sphere_add(segments=120,ring_count=40)
cushion=finish("Seat","pin-tucked velvet")
for v in cushion.data.vertices:
    x,y,z=v.co
    a=math.atan2(y,x)
    rad=math.sqrt(x*x+y*y)
    squash=1-.041*(.5+.5*cos(18*a))**1.85*rad
    v.co=(px+x*1.063*squash,-pz+y*.788*squash,
          .153+.267*z+.058*rad**2-.024*(.5+.5*cos(18*a))**2*rad**3)
line([(px+1.061*cos(a)*(1-.041*(.5+.5*cos(18*a))**1.85),.177,
       pz+.786*sin(a)*(1-.041*(.5+.5*cos(18*a))**1.85)) for a in [i*pi/144 for i in range(288)]],.012,"Piping",True)
# Folded quilt with diamond embroidered motifs in the foreground
section="Blanket"
ball((-1.858,.022,.629),(.999,.409,.704),"Violet",-.19,40)
for i in range(8):
    x=-2.83+i*.159
    h=.376-.096*i+.124*sin(.83*i)
    ball((x,h,.945),(.285,.428,.446),"Lavender" if i%3 else "Satin",.43,24)
for i in range(4):
    x=-2.685+i*.36
    ball((x,.349-.12*i,1.249),(.12,.127,.069),"Paper",-.23)
# Authoring camera and warm key lights for Blender inspection
def direct(o,target):
    o.rotation_euler = (pt(target)-o.location).to_track_quat("-Z","Y").to_euler()
bpy.ops.object.camera_add(location=pt((0,1.869,5.38)))
scene.camera=bpy.context.object
direct(scene.camera,(0,1.17,0))
scene.camera.data.lens=39
scene.render.resolution_x=1536
scene.render.resolution_y=768
for loc,power,size,color in [((2.545,4.345,3.26),255,3.4,(1,.79,.61)),((-2.11,2.723,2.39),98,2.02,(1,.659,.77))]:
    bpy.ops.object.light_add(type="AREA",location=pt(loc))
    light=bpy.context.object
    light.data.energy=power
    light.data.shape="DISK"
    light.data.size=size
    light.data.color=color
    direct(light,(0,1.1,0))
scene.world=bpy.data.worlds.new("Sky bounce")
scene.world.color=(.51,.34,.46)
bpy.ops.object.select_all(action="DESELECT")
bpy.ops.wm.save_as_mainfile(filepath=str(out/"cloud-office.blend"))
# Combine static pieces by material so the per-frame cost stays low.
for ob in list(scene.objects):
    ob.select_set(ob.type in ("MESH","CURVE"))
bpy.context.view_layer.objects.active=cushion
bpy.ops.object.convert(target="MESH")
objects=list(bpy.context.selected_objects)
bpy.ops.object.select_all(action="DESELECT")
for mat in materials.values():
    group=[o for o in objects if o.active_material==mat]
    if not group:
        continue
    objects=[o for o in objects if o.active_material!=mat]
    for ob in group:
        ob.select_set(True)
    bpy.context.view_layer.objects.active=group[0]
    if len(group)>1:
        bpy.ops.object.join()
    group[0].name=mat.name
    bpy.ops.object.transform_apply(location=True,rotation=True,scale=True)
    bpy.ops.object.select_all(action="DESELECT")
bpy.ops.export_scene.gltf(filepath=str(out/"cloud-office.glb"),export_format="GLB",
    export_texcoords=False,export_cameras=False,export_lights=False,export_animations=False)
print("CLOUD OFFICE EXPORTED")

# Optional Cycles light bake. The runtime still uses the original 3D meshes,
# dynamic sky and animated lights. No external texture files are needed.
def bake_room():
    scene.render.engine="CYCLES"
    scene.cycles.device="CPU"
    scene.cycles.samples=8
    scene.cycles.max_bounces=3
    scene.cycles.diffuse_bounces=2
    scene.render.threads_mode="FIXED"
    scene.render.threads=3
    scene.world.use_nodes=True
    world=scene.world.node_tree.nodes.get("Background")
    world.inputs[0].default_value=(.61,.46,.69,1)
    world.inputs[1].default_value=.71
    for loc,energy,size,color in [
        ((.641,1.87,-1.154),98,1.27,(1,.719,.569)),
        ((-2.223,.989,-.48),5,.281,(1,.484,.097)),
        ((1.64,2.736,.131),29,.531,(1,.78,.69))]:
        bpy.ops.object.light_add(type="POINT",location=pt(loc))
        lamp=bpy.context.object.data
        lamp.energy=energy
        lamp.color=color
        lamp.shadow_soft_size=size
    image=bpy.data.images.new("CloudOffice",width=2048,height=2048,alpha=False)
    for m in materials.values():
        nodes=m.node_tree.nodes
        links=m.node_tree.links
        bsdf=nodes.get("Principled BSDF")
        timber=m.name in ("Oak","Honey","Bark","OakInside","WoodEdge")
        fabric=m.name in ("Satin","Piping","Lavender","Seat","Violet","BlushPlaster")
        if timber or fabric:
            coords=nodes.new("ShaderNodeTexCoord")
            mapping=nodes.new("ShaderNodeMapping")
            mapping.inputs["Scale"].default_value=(2,12,23) if timber else (87,87,87)
            noise=nodes.new("ShaderNodeTexNoise")
            noise.inputs["Scale"].default_value=3.8
            noise.inputs["Detail"].default_value=4.9
            noise.inputs["Distortion"].default_value=.3
            links.new(coords.outputs["Object"],mapping.inputs["Vector"])
            links.new(mapping.outputs[0],noise.inputs["Vector"])
            bump=nodes.new("ShaderNodeBump")
            bump.inputs["Distance"].default_value=.011 if timber else .018
            bump.inputs["Strength"].default_value=.33
            links.new(noise.outputs["Fac"],bump.inputs["Height"])
            links.new(bump.outputs[0],bsdf.inputs["Normal"])
            ramp=nodes.new("ShaderNodeValToRGB")
            for index,level in ((0,.62),(1,1.17)):
                ramp.color_ramp.elements[index].position=.266 if index==0 else .749
                ramp.color_ramp.elements[index].color=[v*level for v in list(m.diffuse_color)[:3]]+[1]
            links.new(noise.outputs["Fac"],ramp.inputs[0])
            links.new(ramp.outputs["Color"],bsdf.inputs["Base Color"])
        tex=nodes.new("ShaderNodeTexImage")
        tex.image=image
        tex.select=True
        nodes.active=tex
    all_meshes=[o for o in scene.objects if o.type=="MESH"]
    bpy.ops.object.select_all(action="DESELECT")
    for o in all_meshes:
        o.select_set(True)
        for i in list(o.data.uv_layers):
            o.data.uv_layers.remove(i)
        o.data.uv_layers.new(name="UVMap")
    bpy.context.view_layer.objects.active=all_meshes[0]
    bpy.ops.object.mode_set(mode="EDIT")
    bpy.ops.mesh.select_all(action="SELECT")
    bpy.ops.uv.smart_project(angle_limit=1.244,island_margin=.0028,margin_method="FRACTION",
        rotate_method="AXIS_ALIGNED_Y",scale_to_bounds=True)
    bpy.ops.object.mode_set(mode="OBJECT")
    bpy.ops.export_scene.gltf(filepath=str(out/"office-uv.glb"),export_format="GLB",
        export_texcoords=True,export_cameras=False,export_lights=False,export_animations=False,
        export_image_format="NONE")
    print("BAKING ROOM",flush=True)
    bpy.ops.object.bake(type="COMBINED", margin=5, use_clear=True,
        pass_filter={"DIRECT","INDIRECT","COLOR","DIFFUSE","GLOSSY","EMIT"})
    image.filepath_raw=str(out/"cloud-light.webp")
    image.file_format="WEBP"
    image.save()
    print("CLOUD OFFICE BAKED",flush=True)

if "--bake" in sys.argv:
    bake_room()
