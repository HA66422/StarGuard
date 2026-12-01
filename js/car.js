'use strict';
/* 车辆模型（局部坐标：+x 车头，+y 上，+z 右侧） */
window.CarModel = (function () {

  // 分段棱台：x0..x1 纵向，y0..y1 高度，w=底部半宽(前/后)，wt=顶部半宽
  function seg(b, x0, x1, y0, y1, w0, w1, wt0, wt1, col, opt) {
    opt = opt || {};
    const p = [
      [x0, y0, w0], [x1, y0, w1], [x1, y0, -w1], [x0, y0, -w0],
      [x0, y1, wt0], [x1, y1, wt1], [x1, y1, -wt1], [x0, y1, -wt0]
    ];
    MB.hull(b, p, col, { top: opt.top, side: opt.side, bottom: opt.bottom });
  }

  function build(color, accent) {
    const body = MB.create();
    const glass = '#1d2a38';
    const dark = '#20242b';
    const paint = color || '#e2452f';
    const acc = accent || '#f2f4f8';

    // 底盘
    seg(body, -2.0, 1.95, 0.16, 0.3, 0.9, 0.86, 0.92, 0.9, dark);
    // 后段
    seg(body, -2.05, -0.55, 0.3, 0.9, 0.96, 0.99, 0.9, 0.94, paint, { top: U.shade(U.hex(paint), 0.86) });
    // 中段
    seg(body, -0.55, 0.95, 0.28, 0.82, 0.99, 0.97, 0.94, 0.88, paint, { top: U.shade(U.hex(paint), 0.9) });
    // 前段（楔形车头）
    seg(body, 0.95, 2.15, 0.24, 0.6, 0.97, 0.7, 0.9, 0.52, paint, { top: U.shade(U.hex(paint), 0.94) });
    // 前保险杠
    MB.box(body, 2.12, 0.36, 0, 0.16, 0.3, 1.5, dark);
    // 前唇
    MB.box(body, 2.0, 0.16, 0, 0.5, 0.08, 1.72, dark);
    // 座舱（玻璃）
    seg(body, -0.6, 0.82, 0.78, 1.3, 0.9, 0.76, 0.74, 0.5, glass);
    // 车顶
    MB.box(body, 0.06, 1.31, 0, 1.0, 0.06, 1.42, paint);
    // A 柱侧窗框
    MB.box(body, 0.7, 1.05, 0.72, 0.1, 0.5, 0.06, acc);
    MB.box(body, 0.7, 1.05, -0.72, 0.1, 0.5, 0.06, acc);
    // 引擎盖条纹
    MB.box(body, 1.4, 0.62, 0, 1.2, 0.02, 0.34, acc);
    MB.box(body, -1.2, 0.91, 0, 1.4, 0.02, 0.34, acc);
    // 侧裙
    MB.box(body, 0.0, 0.24, 0.99, 3.0, 0.16, 0.08, dark);
    MB.box(body, 0.0, 0.24, -0.99, 3.0, 0.16, 0.08, dark);
    // 后翼
    MB.box(body, -2.0, 1.06, 0, 0.5, 0.06, 1.9, acc);
    MB.box(body, -2.0, 1.15, 0.92, 0.5, 0.24, 0.05, dark);
    MB.box(body, -2.0, 1.15, -0.92, 0.5, 0.24, 0.05, dark);
    MB.box(body, -2.0, 0.92, 0.55, 0.14, 0.3, 0.1, dark);
    MB.box(body, -2.0, 0.92, -0.55, 0.14, 0.3, 0.1, dark);
    // 后扩散器
    MB.box(body, -2.05, 0.2, 0, 0.3, 0.16, 1.7, dark);
    // 后视镜
    MB.box(body, 0.75, 1.02, 0.98, 0.18, 0.12, 0.22, dark);
    MB.box(body, 0.75, 1.02, -0.98, 0.18, 0.12, 0.22, dark);
    // 排气管
    MB.cyl(body, -2.12, 0.34, 0.3, 0.09, 0.14, '#7d838c', { axis: 'x', segs: 6 });
    MB.cyl(body, -2.12, 0.34, -0.3, 0.09, 0.14, '#7d838c', { axis: 'x', segs: 6 });

    // 灯：前白后红（单独网格，方便尾灯亮灭）
    const lights = MB.create();
    MB.box(lights, 2.16, 0.5, 0.55, 0.06, 0.14, 0.4, '#fff6d8');
    MB.box(lights, 2.16, 0.5, -0.55, 0.06, 0.14, 0.4, '#fff6d8');
    const tail = MB.create();
    MB.box(tail, -2.09, 0.66, 0.62, 0.05, 0.16, 0.46, '#ff2a1e');
    MB.box(tail, -2.09, 0.66, -0.62, 0.05, 0.16, 0.46, '#ff2a1e');

    // 车轮（原点在轮心）
    const wheel = MB.create();
    MB.cyl(wheel, 0, 0, 0, 0.36, 0.3, '#15171b', { axis: 'z', segs: 12 });
    MB.cyl(wheel, 0, 0, 0.155, 0.21, 0.02, '#c8ccd4', { axis: 'z', segs: 10 });
    MB.cyl(wheel, 0, 0, -0.155, 0.21, 0.02, '#c8ccd4', { axis: 'z', segs: 10 });
    for (let k = 0; k < 5; k++) {
      const a = k / 5 * U.TAU;
      MB.box(wheel, Math.cos(a) * 0.11, Math.sin(a) * 0.11, 0.166, 0.14, 0.05, 0.01, '#9aa0aa');
    }

    return { body, wheel, lights, tail };
  }

  return { build };
})();
