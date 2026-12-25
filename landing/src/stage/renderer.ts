import {
  add, cross, normalize, orthographic, outside, product, through, times, vec, view,
  type Affine, type Camera, type Matrix, type Vec3,
} from './math.ts';
import { POSITION_STEPS, VERTEX_BYTES, type Mesh, type ModelPack } from './models.ts';
import { depthVertex, depthFragment, groundFragment, groundVertex, solidFragment, solidVertex } from './shaders.ts';

export type { Camera };

export interface Light {
  key: Vec3;
  keyColor: Vec3;
  sky: Vec3;
  floor: Vec3;
  boxes: Vec3;
  exposure: number;
  softness: number;
  lantern?: { at: Vec3; color: Vec3; reach: number };
}

export interface Ground {
  y: number;
  color: Vec3;
  strength: number;
  center: Vec3;
  radius: number;
  foot?: [number, number, number, number];
  depth?: number;
}

export interface Shot {
  camera: Camera;
  light: Light;
  ground?: Ground;
  focus: { center: Vec3; radius: number };
}

export interface Instance {
  at: Affine;
  tint?: Vec3;
  glow?: number;
}

export interface Picture {
  texture: WebGLTexture;
  across: [number, number, number, number];
  upward: [number, number, number, number];
  area?: [number, number, number, number];
}

export interface Draw {
  pack: ModelPack;
  mesh: Mesh;
  instances: Instance[];
  picture?: Picture;
  glass?: boolean;
  casts?: boolean;
}

const INSTANCE_FLOATS = 16;
const WHITE = vec(1, 1, 1);
const NOWHERE = vec();

class Program {
  readonly handle: WebGLProgram;
  private readonly places = new Map<string, WebGLUniformLocation | null>();

  constructor(private readonly gl: WebGL2RenderingContext, vertex: string, fragment: string) {
    this.handle = gl.createProgram();
    for (const [type, source] of [[gl.VERTEX_SHADER, vertex], [gl.FRAGMENT_SHADER, fragment]] as const) {
      const shader = gl.createShader(type);
      if (!shader) throw new Error('WebGL context lost');
      gl.shaderSource(shader, source);
      gl.compileShader(shader);
      gl.attachShader(this.handle, shader);
    }
    gl.linkProgram(this.handle);
  }

  get ready(): boolean {
    const { gl, handle } = this;
    if (gl.getProgramParameter(handle, gl.LINK_STATUS)) return true;
    const logs = (gl.getAttachedShaders(handle) ?? []).map((shader) => gl.getShaderInfoLog(shader));
    throw new Error([gl.getProgramInfoLog(handle), ...logs].filter(Boolean).join('\n'));
  }

  at(name: string): WebGLUniformLocation | null {
    let place = this.places.get(name);
    if (place === undefined) this.places.set(name, place = this.gl.getUniformLocation(this.handle, name));
    return place;
  }

  vector(name: string, { x, y, z }: Vec3): void {
    this.gl.uniform3f(this.at(name), x, y, z);
  }
}

const shows = ({ mesh, instances }: Draw, view: Matrix): boolean => instances.some(({ at }) => !outside(view, at, mesh.min, mesh.size));

function drawsInSoftware(gl: WebGL2RenderingContext): boolean {
  const names = [gl.RENDERER, gl.getExtension('WEBGL_debug_renderer_info')?.UNMASKED_RENDERER_WEBGL].map((key) => key && gl.getParameter(key));
  return /swiftshader|llvmpipe|softpipe|software|basic render/i.test(names.join());
}

export class Renderer {
  readonly canvas: HTMLCanvasElement;
  readonly lightweight: boolean;
  private readonly gl: WebGL2RenderingContext;
  private readonly solid: Program;
  private readonly depth: Program;
  private readonly ground: Program;
  private readonly packs = new Map<ModelPack, WebGLVertexArrayObject>();
  private readonly instances: WebGLBuffer;
  private readonly corners: WebGLVertexArrayObject;
  private readonly shadowTarget: WebGLFramebuffer;
  private readonly shadowSize: number;
  private readonly blank: WebGLTexture;
  private data = new Float32Array(INSTANCE_FLOATS * 64);
  private offsets: number[] = [];

  constructor(options: { detailed: boolean; onLost: () => void }) {
    this.canvas = document.createElement('canvas');
    const preferred = this.canvas.getContext('webgl2', {
      alpha: true, antialias: true, premultipliedAlpha: true, powerPreference: 'high-performance', failIfMajorPerformanceCaveat: true,
    });
    // Some browsers reject the high-performance request even when they
    // can supply a usable default WebGL 2 context.
    const gl = preferred ?? this.canvas.getContext('webgl2', { alpha: true, antialias: false });
    if (!gl) throw new Error('WebGL 2 unavailable');
    this.lightweight = !preferred || drawsInSoftware(gl);
    this.gl = gl;
    this.canvas.addEventListener('webglcontextlost', options.onLost, { once: true });
    const taps = this.lightweight ? 4 : options.detailed ? 14 : 8;
    this.solid = new Program(gl, solidVertex, solidFragment(taps));
    this.depth = new Program(gl, depthVertex, depthFragment);
    this.ground = new Program(gl, groundVertex, groundFragment(taps));
    this.instances = gl.createBuffer();
    this.corners = gl.createVertexArray();
    gl.bindVertexArray(this.corners);
    gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
    gl.bindVertexArray(null);

    this.shadowSize = this.lightweight ? 512 : options.detailed ? 2048 : 1024;
    const map = gl.createTexture();
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, map);
    gl.texStorage2D(gl.TEXTURE_2D, 1, gl.DEPTH_COMPONENT24, this.shadowSize, this.shadowSize);
    for (const [name, value] of [
      [gl.TEXTURE_COMPARE_MODE, gl.COMPARE_REF_TO_TEXTURE], [gl.TEXTURE_COMPARE_FUNC, gl.LEQUAL],
      [gl.TEXTURE_MIN_FILTER, gl.LINEAR], [gl.TEXTURE_MAG_FILTER, gl.LINEAR],
      [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE],
    ] as const) gl.texParameteri(gl.TEXTURE_2D, name, value);
    this.shadowTarget = gl.createFramebuffer();
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.shadowTarget);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.TEXTURE_2D, map, 0);
    gl.drawBuffers([gl.NONE]);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);

    this.blank = gl.createTexture();
    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D, this.blank);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array(4));
  }

  get lost(): boolean {
    return this.gl.isContextLost();
  }

  async compile(): Promise<void> {
    const { gl } = this;
    const parallel = gl.getExtension('KHR_parallel_shader_compile');
    const programs = [this.solid, this.depth, this.ground];
    while (parallel && !programs.every(({ handle }) => gl.getProgramParameter(handle, parallel.COMPLETION_STATUS_KHR))) {
      await new Promise((resolve) => setTimeout(resolve, 16));
    }
    if (!programs.every((program) => program.ready)) throw new Error('Shaders did not link');
  }

  private upload(pack: ModelPack): WebGLVertexArrayObject {
    const known = this.packs.get(pack);
    if (known) return known;
    const { gl } = this;
    const array = gl.createVertexArray();
    gl.bindVertexArray(array);
    gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
    gl.bufferData(gl.ARRAY_BUFFER, pack.vertices, gl.STATIC_DRAW);
    gl.vertexAttribPointer(0, 3, gl.UNSIGNED_SHORT, false, VERTEX_BYTES, 0);
    gl.vertexAttribPointer(1, 2, gl.UNSIGNED_BYTE, false, VERTEX_BYTES, 6);
    gl.vertexAttribPointer(2, 3, gl.BYTE, true, VERTEX_BYTES, 8);
    gl.vertexAttribPointer(3, 3, gl.UNSIGNED_BYTE, true, VERTEX_BYTES, 12);
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, gl.createBuffer());
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, pack.indices, gl.STATIC_DRAW);
    for (let i = 0; i < 8; i++) gl.enableVertexAttribArray(i);
    for (let i = 4; i < 8; i++) gl.vertexAttribDivisor(i, 1);
    this.packs.set(pack, array);
    return array;
  }

  picture(source: HTMLCanvasElement, previous?: WebGLTexture): WebGLTexture {
    const { gl } = this;
    const texture = previous ?? gl.createTexture();
    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D, texture);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, source);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
    gl.generateMipmap(gl.TEXTURE_2D);
    if (!previous) {
      const sharp = gl.getExtension('EXT_texture_filter_anisotropic');
      if (sharp) gl.texParameteri(gl.TEXTURE_2D, sharp.TEXTURE_MAX_ANISOTROPY_EXT, 8);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    }
    return texture;
  }

  deletePicture(texture: WebGLTexture | undefined): void {
    if (texture) this.gl.deleteTexture(texture);
  }

  render(shot: Shot, draws: Draw[], width: number, height: number): void {
    const { gl } = this;
    if (this.lost) return;
    if (this.canvas.width < width) this.canvas.width = width;
    if (this.canvas.height < height) this.canvas.height = height;
    const offsets = this.fill(draws);
    const { focus, light, camera } = shot;
    const key = normalize(light.key);
    const reach = focus.radius * 2;
    const lightView = product(
      orthographic(focus.radius, 1, reach * 2),
      view(add(focus.center, times(key, reach)), focus.center, Math.abs(key.y) > .98 ? vec(0, 0, 1) : vec(0, 1, 0)),
    );
    const viewProjection = through(camera, width / height);
    const softness = light.softness / (focus.radius * 2);

    gl.enable(gl.DEPTH_TEST);
    gl.enable(gl.CULL_FACE);
    gl.disable(gl.BLEND);
    gl.depthMask(true);
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.shadowTarget);
    gl.viewport(0, 0, this.shadowSize, this.shadowSize);
    gl.clear(gl.DEPTH_BUFFER_BIT);
    gl.enable(gl.POLYGON_OFFSET_FILL);
    gl.polygonOffset(1.6, 3);
    gl.useProgram(this.depth.handle);
    gl.uniformMatrix4fv(this.depth.at('u_viewProjection'), false, lightView);
    draws.forEach((draw, i) => {
      if (!draw.glass && draw.casts !== false && shows(draw, lightView)) this.instanced(this.depth, draw, offsets[i]!);
    });
    gl.disable(gl.POLYGON_OFFSET_FILL);

    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.viewport(0, 0, width, height);
    gl.scissor(0, 0, width, height);
    gl.enable(gl.SCISSOR_TEST);
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    gl.disable(gl.SCISSOR_TEST);

    const { solid } = this;
    gl.useProgram(solid.handle);
    gl.uniform1i(solid.at('u_shadowMap'), 0);
    gl.uniform1i(solid.at('u_picture'), 1);
    gl.uniformMatrix4fv(solid.at('u_viewProjection'), false, viewProjection);
    gl.uniformMatrix4fv(solid.at('u_light'), false, lightView);
    gl.uniform1f(solid.at('u_lift'), focus.radius * 2.4 / this.shadowSize);
    gl.uniform1f(solid.at('u_softness'), softness);
    gl.uniform1f(solid.at('u_exposure'), light.exposure);
    solid.vector('u_eye', camera.eye);
    solid.vector('u_key', key);
    solid.vector('u_keySide', normalize(cross(vec(0, 1, 0), key)));
    solid.vector('u_keyColor', light.keyColor);
    solid.vector('u_sky', light.sky);
    solid.vector('u_floor', light.floor);
    solid.vector('u_boxes', light.boxes);
    solid.vector('u_lantern', light.lantern?.at ?? NOWHERE);
    solid.vector('u_lanternColor', light.lantern?.color ?? NOWHERE);
    gl.uniform1f(solid.at('u_lanternReach'), light.lantern?.reach ?? 1);
    draws.forEach((draw, i) => {
      if (!draw.glass && shows(draw, viewProjection)) this.instanced(solid, draw, offsets[i]!);
    });

    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    gl.depthMask(false);
    if (shot.ground) this.floor(shot.ground, viewProjection, lightView, softness);
    if (draws.some(({ glass }) => glass)) {
      gl.useProgram(solid.handle);
      draws.forEach((draw, i) => {
        if (draw.glass && shows(draw, viewProjection)) this.instanced(solid, draw, offsets[i]!);
      });
    }
    gl.depthMask(true);
  }

  present(target: CanvasRenderingContext2D, width: number, height: number): void {
    target.clearRect(0, 0, width, height);
    target.drawImage(this.canvas, 0, this.canvas.height - height, width, height, 0, 0, width, height);
  }

  private fill(draws: Draw[]): number[] {
    const { gl } = this;
    const total = draws.reduce((sum, draw) => sum + draw.instances.length, 0);
    if (this.data.length < total * INSTANCE_FLOATS) this.data = new Float32Array(total * INSTANCE_FLOATS * 2);
    const offsets = this.offsets;
    offsets.length = 0;
    let o = 0;
    for (const { instances } of draws) {
      offsets.push(o * 4);
      for (const { at: m, tint = WHITE, glow = 0 } of instances) {
        // Direct writes avoid allocating a temporary array for every visible instance.
        const data = this.data;
        data[o] = m.xx; data[o + 1] = m.xy; data[o + 2] = m.xz; data[o + 3] = m.x;
        data[o + 4] = m.yx; data[o + 5] = m.yy; data[o + 6] = m.yz; data[o + 7] = m.y;
        data[o + 8] = m.zx; data[o + 9] = m.zy; data[o + 10] = m.zz; data[o + 11] = m.z;
        data[o + 12] = tint.x; data[o + 13] = tint.y; data[o + 14] = tint.z; data[o + 15] = glow;
        o += INSTANCE_FLOATS;
      }
    }
    gl.bindVertexArray(null);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.instances);
    gl.bufferData(gl.ARRAY_BUFFER, this.data.subarray(0, o), gl.DYNAMIC_DRAW);
    return offsets;
  }

  private instanced(program: Program, { pack, mesh, instances, picture }: Draw, offset: number): void {
    if (!instances.length) return;
    const { gl } = this;
    gl.bindVertexArray(this.upload(pack));
    gl.bindBuffer(gl.ARRAY_BUFFER, this.instances);
    for (let i = 0; i < 4; i++) gl.vertexAttribPointer(4 + i, 4, gl.FLOAT, false, INSTANCE_FLOATS * 4, offset + i * 16);
    program.vector('u_min', mesh.min);
    program.vector('u_size', times(mesh.size, 1 / POSITION_STEPS));
    if (program === this.solid) {
      gl.activeTexture(gl.TEXTURE1);
      gl.bindTexture(gl.TEXTURE_2D, picture?.texture ?? this.blank);
      gl.uniform1i(program.at('u_hasPicture'), picture ? 1 : 0);
      if (picture) {
        gl.uniform4f(program.at('u_across'), ...picture.across);
        gl.uniform4f(program.at('u_upward'), ...picture.upward);
        gl.uniform4f(program.at('u_pictureArea'), ...(picture.area ?? [0, 0, 1, 1]));
      }
    }
    gl.drawElementsInstanced(gl.TRIANGLES, mesh.count, gl.UNSIGNED_INT, mesh.first * 4, instances.length);
  }

  private floor(ground: Ground, viewProjection: Matrix, lightView: Matrix, softness: number): void {
    const { gl } = this;
    const program = this.ground;
    gl.useProgram(program.handle);
    gl.disable(gl.CULL_FACE);
    gl.uniform1i(program.at('u_shadowMap'), 0);
    gl.uniformMatrix4fv(program.at('u_viewProjection'), false, viewProjection);
    gl.uniformMatrix4fv(program.at('u_light'), false, lightView);
    gl.uniform4f(program.at('u_plane'), ground.center.x, ground.y, ground.center.z, ground.radius);
    gl.uniform4f(program.at('u_shade'), ground.color.x, ground.color.y, ground.color.z, ground.strength);
    gl.uniform4f(program.at('u_foot'), ...(ground.foot ?? [0, 0, 0, 0]));
    gl.uniform1f(program.at('u_softness'), softness);
    gl.uniform1f(program.at('u_depth'), ground.depth ?? 1e6);
    gl.bindVertexArray(this.corners);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    gl.enable(gl.CULL_FACE);
  }
}
