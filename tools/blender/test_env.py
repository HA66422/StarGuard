# 环境自检：bpy 可用性、glTF 导出、无头渲染（Cycles CPU / Workbench）
import bpy, os, sys, time

OUT = os.path.join(os.path.dirname(bpy.data.filepath) or os.getcwd(), "_test")
OUT = os.path.abspath(os.path.join(os.path.dirname(__file__) if "__file__" in dir() else ".", "_test"))
os.makedirs(OUT, exist_ok=True)
print("BLENDER", bpy.app.version_string)

# 清空场景
bpy.ops.wm.read_factory_settings(use_empty=True)

# 1) 建个带顶点色的立方体
bpy.ops.mesh.primitive_cube_add(size=2, location=(0, 0, 0))
ob = bpy.context.object
me = ob.data
col = me.color_attributes.new(name="Col", type='FLOAT_COLOR', domain='CORNER')
for i in range(len(col.data)):
    col.data[i].color = (1.0, 0.35, 0.1, 1.0)
mat = bpy.data.materials.new("M")
mat.use_nodes = True
mat.node_tree.nodes["Principled BSDF"].inputs["Base Color"].default_value = (1.0, 0.35, 0.1, 1.0)
me.materials.append(mat)

# 2) 相机 + 灯
cam_data = bpy.data.cameras.new("Cam"); cam = bpy.data.objects.new("Cam", cam_data)
bpy.context.collection.objects.link(cam); cam.location = (5, -5, 3.5)
cam.rotation_euler = (1.0, 0.0, 0.78)
bpy.context.scene.camera = cam
sun_d = bpy.data.lights.new("Sun", 'SUN'); sun = bpy.data.objects.new("Sun", sun_d)
bpy.context.collection.objects.link(sun); sun.rotation_euler = (0.9, 0.2, 0.6)

# 3) 导出 GLB
glb = os.path.join(OUT, "test.glb")
t0 = time.time()
bpy.ops.export_scene.gltf(filepath=glb, export_format='GLB',
                          export_apply=True, export_yup=True,
                          export_normals=True, export_vertex_color='ACTIVE',
                          export_materials='EXPORT', export_cameras=False, export_lights=False)
print("GLB", os.path.getsize(glb), "bytes in %.1fs" % (time.time() - t0))

# 4) 渲染：先试 Workbench（最快），再试 Cycles CPU
sc = bpy.context.scene
sc.render.resolution_x = 320; sc.render.resolution_y = 240
sc.render.image_settings.file_format = 'PNG'
for engine, tag in (('BLENDER_WORKBENCH', 'wb'), ('CYCLES', 'cy')):
    try:
        sc.render.engine = engine
        if engine == 'CYCLES':
            sc.cycles.device = 'CPU'
            sc.cycles.samples = 16
        sc.render.filepath = os.path.join(OUT, "render_%s.png" % tag)
        t0 = time.time()
        bpy.ops.render.render(write_still=True)
        print("RENDER", tag, "ok %.1fs" % (time.time() - t0), os.path.getsize(sc.render.filepath + ".png") if os.path.exists(sc.render.filepath + ".png") else os.path.getsize(sc.render.filepath))
    except Exception as e:
        print("RENDER", tag, "FAIL", repr(e)[:300])
print("DONE")
