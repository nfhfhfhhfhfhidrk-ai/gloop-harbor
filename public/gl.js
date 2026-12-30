(function () {
  'use strict';

  function mat4Multiply(a, b) {
    const out = new Float32Array(16);
    for (let c = 0; c < 4; c++) {
      for (let r = 0; r < 4; r++) {
        out[c * 4 + r] =
          a[r] * b[c * 4] + a[4 + r] * b[c * 4 + 1] +
          a[8 + r] * b[c * 4 + 2] + a[12 + r] * b[c * 4 + 3];
      }
    }
    return out;
  }

  function perspective(fov, aspect, near, far) {
    const f = 1 / Math.tan(fov / 2), nf = 1 / (near - far);
    return new Float32Array([
      f / aspect, 0, 0, 0,
      0, f, 0, 0,
      0, 0, (far + near) * nf, -1,
      0, 0, (2 * far * near) * nf, 0
    ]);
  }

  function normalize(v) {
    const l = Math.hypot(v[0], v[1], v[2]) || 1;
    return [v[0] / l, v[1] / l, v[2] / l];
  }

  function lookAt(eye, target, up) {
    const z = normalize([eye[0] - target[0], eye[1] - target[1], eye[2] - target[2]]);
    const x = normalize([up[1] * z[2] - up[2] * z[1], up[2] * z[0] - up[0] * z[2], up[0] * z[1] - up[1] * z[0]]);
    const y = [z[1] * x[2] - z[2] * x[1], z[2] * x[0] - z[0] * x[2], z[0] * x[1] - z[1] * x[0]];
    return new Float32Array([
      x[0], y[0], z[0], 0,
      x[1], y[1], z[1], 0,
      x[2], y[2], z[2], 0,
      -(x[0] * eye[0] + x[1] * eye[1] + x[2] * eye[2]),
      -(y[0] * eye[0] + y[1] * eye[1] + y[2] * eye[2]),
      -(z[0] * eye[0] + z[1] * eye[1] + z[2] * eye[2]), 1
    ]);
  }

  function modelMatrix(pos, q, scale) {
    const x = q[0] || 0, y = q[1] || 0, z = q[2] || 0, w = q[3] ?? 1;
    const s = scale || 1;
    const xx = x*x, yy = y*y, zz = z*z, xy = x*y, xz = x*z, yz = y*z, wx = w*x, wy = w*y, wz = w*z;
    return new Float32Array([
      s*(1-2*(yy+zz)), s*2*(xy+wz), s*2*(xz-wy), 0,
      s*2*(xy-wz), s*(1-2*(xx+zz)), s*2*(yz+wx), 0,
      s*2*(xz+wy), s*2*(yz-wx), s*(1-2*(xx+yy)), 0,
      pos[0] || 0, pos[1] || 0, pos[2] || 0, 1
    ]);
  }

  class Renderer {
    constructor(canvas) {
      this.canvas = canvas;
      this.gl = canvas.getContext('webgl', { antialias: true, alpha: false });
      if (!this.gl) throw new Error('WebGL unavailable');
      const gl = this.gl;
      const vs = `
        attribute vec3 aPos;
        attribute vec3 aColor;
        uniform mat4 uMvp;
        uniform float uPointSize;
        varying vec3 vColor;
        void main(){
          gl_Position=uMvp*vec4(aPos,1.0);
          gl_PointSize=uPointSize;
          vColor=aColor;
        }`;
      const fs = `
        precision mediump float;
        varying vec3 vColor;
        void main(){
          gl_FragColor=vec4(vColor,1.0);
        }`;
      const compile = (type, source) => {
        const shader = gl.createShader(type);
        gl.shaderSource(shader, source);
        gl.compileShader(shader);
        if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(shader));
        return shader;
      };
      this.program = gl.createProgram();
      gl.attachShader(this.program, compile(gl.VERTEX_SHADER, vs));
      gl.attachShader(this.program, compile(gl.FRAGMENT_SHADER, fs));
      gl.linkProgram(this.program);
      if (!gl.getProgramParameter(this.program, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(this.program));
      this.aPos = gl.getAttribLocation(this.program, 'aPos');
      this.aColor = gl.getAttribLocation(this.program, 'aColor');
      this.uMvp = gl.getUniformLocation(this.program, 'uMvp');
      this.uPointSize = gl.getUniformLocation(this.program, 'uPointSize');
      this.eye = [0, 2, 6];
      this.target = [0, 0, 0];
      this.projection = perspective(Math.PI / 3, 1, 0.05, 200);
      gl.enable(gl.DEPTH_TEST);
      gl.clearColor(0.08, 0.13, 0.24, 1);
    }

    resize() {
      const dpr = Math.min(devicePixelRatio || 1, 2);
      const w = Math.floor(this.canvas.clientWidth * dpr);
      const h = Math.floor(this.canvas.clientHeight * dpr);
      if (this.canvas.width !== w || this.canvas.height !== h) {
        this.canvas.width = w;
        this.canvas.height = h;
      }
      this.gl.viewport(0, 0, w, h);
      this.projection = perspective(Math.PI / 3, w / h, 0.05, 200);
    }

    setCamera(eye, target) {
      this.eye = eye;
      this.target = target;
    }

    begin() {
      this.resize();
      this.gl.clear(this.gl.COLOR_BUFFER_BIT | this.gl.DEPTH_BUFFER_BIT);
      this.gl.useProgram(this.program);
    }

    drawItem(item, pos, q, scale) {
      if (!item || !item.blobs) return;
      const gl = this.gl;
      const data = [];
      for (const blob of item.blobs) {
        const rgb = [
          parseInt(blob.c.slice(1, 3), 16) / 255,
          parseInt(blob.c.slice(3, 5), 16) / 255,
          parseInt(blob.c.slice(5, 7), 16) / 255
        ];
        for (let i = 0; i < blob.p.length; i += 3) data.push(blob.p[i], blob.p[i + 1], blob.p[i + 2], rgb[0], rgb[1], rgb[2]);
      }
      if (!data.length) return;
      const buffer = gl.createBuffer();
      gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
      gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(data), gl.STATIC_DRAW);
      gl.enableVertexAttribArray(this.aPos);
      gl.vertexAttribPointer(this.aPos, 3, gl.FLOAT, false, 24, 0);
      gl.enableVertexAttribArray(this.aColor);
      gl.vertexAttribPointer(this.aColor, 3, gl.FLOAT, false, 24, 12);
      const view = lookAt(this.eye, this.target, [0, 1, 0]);
      const vp = mat4Multiply(this.projection, view);
      const mvp = mat4Multiply(vp, modelMatrix(pos || [0, 0, 0], q || [0, 0, 0, 1], scale || 1));
      gl.uniformMatrix4fv(this.uMvp, false, mvp);
      gl.uniform1f(this.uPointSize, item.type === 'avatar' ? 18 : 10);
      gl.drawArrays(gl.POINTS, 0, data.length / 6);
      gl.deleteBuffer(buffer);
    }

    drawGround() {
      const tileItem = { type: 'blob', blobs: [] };
      const gl = this.gl;
      const data = [];
      for (let x = -24; x <= 24; x += 2) {
        for (let z = -24; z <= 24; z += 2) {
          const alt = (Math.abs(x + z) % 4 === 0);
          const c = alt ? [0.18, 0.55, 0.48] : [0.11, 0.38, 0.48];
          data.push(x, -0.02, z, c[0], c[1], c[2]);
        }
      }
      tileItem.blobs = [{ c: '#000000', p: [] }];
      const buffer = gl.createBuffer();
      gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
      gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(data), gl.STATIC_DRAW);
      gl.enableVertexAttribArray(this.aPos);
      gl.vertexAttribPointer(this.aPos, 3, gl.FLOAT, false, 24, 0);
      gl.enableVertexAttribArray(this.aColor);
      gl.vertexAttribPointer(this.aColor, 3, gl.FLOAT, false, 24, 12);
      const view = lookAt(this.eye, this.target, [0, 1, 0]);
      gl.uniformMatrix4fv(this.uMvp, false, mat4Multiply(this.projection, view));
      gl.uniform1f(this.uPointSize, 16);
      gl.drawArrays(gl.POINTS, 0, data.length / 6);
      gl.deleteBuffer(buffer);
    }
  }

  window.GloopGL = { Renderer };
})();
