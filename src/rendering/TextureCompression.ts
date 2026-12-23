export interface CompressedTextureCapabilities {
  astc: boolean;
  etc2: boolean;
  s3tc: boolean;
  bptc: boolean;
  preferredFormat: 'astc' | 'bptc' | 's3tc' | 'etc2' | 'rgba8-procedural';
  supportedList: string[];
}

/**
 * Probes WebGL 2 compressed texture extensions so asset loading pipelines
 * can select hardware-compressed formats (ASTC on Android, BC7/S3TC on Windows) when available.
 */
export function detectCompressedTextureFormats(
  gl: WebGL2RenderingContext | WebGLRenderingContext | null,
): CompressedTextureCapabilities {
  if (!gl) {
    return {
      astc: false,
      etc2: false,
      s3tc: false,
      bptc: false,
      preferredFormat: 'rgba8-procedural',
      supportedList: [],
    };
  }

  const has = (name: string): boolean => {
    try {
      return Boolean(gl.getExtension(name));
    } catch {
      return false;
    }
  };

  const astc = has('WEBGL_compressed_texture_astc');
  const etc2 = has('WEBGL_compressed_texture_etc');
  const s3tc = has('WEBGL_compressed_texture_s3tc');
  const bptc = has('EXT_texture_compression_bptc');

  const supportedList: string[] = [];
  if (astc) supportedList.push('ASTC');
  if (etc2) supportedList.push('ETC2');
  if (bptc) supportedList.push('BPTC');
  if (s3tc) supportedList.push('S3TC');

  let preferredFormat: CompressedTextureCapabilities['preferredFormat'] = 'rgba8-procedural';
  if (astc) preferredFormat = 'astc';
  else if (bptc) preferredFormat = 'bptc';
  else if (s3tc) preferredFormat = 's3tc';
  else if (etc2) preferredFormat = 'etc2';

  return { astc, etc2, s3tc, bptc, preferredFormat, supportedList };
}
