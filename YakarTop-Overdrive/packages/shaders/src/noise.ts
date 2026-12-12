/** Paylaşılan GLSL gürültü/yardımcı fonksiyonları (özgün, prosedürel). */
export const NOISE_GLSL = /* glsl */ `
#ifndef YT_NOISE
#define YT_NOISE
float hash12( vec2 p ) { vec3 p3 = fract( vec3( p.xyx ) * 0.1031 ); p3 += dot( p3, p3.yzx + 33.33 ); return fract( ( p3.x + p3.y ) * p3.z ); }
float hash13( vec3 p3 ) { p3 = fract( p3 * 0.1031 ); p3 += dot( p3, p3.zyx + 31.32 ); return fract( ( p3.x + p3.y ) * p3.z ); }
vec2 hash22( vec2 p ) { vec3 p3 = fract( vec3( p.xyx ) * vec3( 0.1031, 0.1030, 0.0973 ) ); p3 += dot( p3, p3.yzx + 33.33 ); return fract( ( p3.xx + p3.yz ) * p3.zy ); }
float vnoise3( vec3 p ) {
  vec3 i = floor( p ); vec3 f = fract( p ); f = f * f * ( 3.0 - 2.0 * f );
  float a = hash13( i ), b = hash13( i + vec3( 1, 0, 0 ) ), c = hash13( i + vec3( 0, 1, 0 ) ), d = hash13( i + vec3( 1, 1, 0 ) );
  float e = hash13( i + vec3( 0, 0, 1 ) ), g = hash13( i + vec3( 1, 0, 1 ) ), h = hash13( i + vec3( 0, 1, 1 ) ), k = hash13( i + vec3( 1, 1, 1 ) );
  return mix( mix( mix( a, b, f.x ), mix( c, d, f.x ), f.y ), mix( mix( e, g, f.x ), mix( h, k, f.x ), f.y ), f.z );
}
float vnoise2( vec2 p ) {
  vec2 i = floor( p ); vec2 f = fract( p ); f = f * f * ( 3.0 - 2.0 * f );
  return mix( mix( hash12( i ), hash12( i + vec2( 1, 0 ) ), f.x ), mix( hash12( i + vec2( 0, 1 ) ), hash12( i + vec2( 1, 1 ) ), f.x ), f.y );
}
float fbm3( vec3 p ) { float s = 0.0, a = 0.5; for ( int i = 0; i < 4; i++ ) { s += a * vnoise3( p ); p = p * 2.03 + 17.1; a *= 0.5; } return s; }
float fbm2( vec2 p ) { float s = 0.0, a = 0.5; for ( int i = 0; i < 5; i++ ) { s += a * vnoise2( p ); p = p * 2.07 + 11.3; a *= 0.5; } return s; }
// Hücre kenarına uzaklık (F2-F1) — buz/lav çatlakları
float voronoi2( vec2 x ) {
  vec2 n = floor( x ), f = fract( x );
  float f1 = 8.0, f2 = 8.0;
  for ( int j = -1; j <= 1; j++ ) for ( int i = -1; i <= 1; i++ ) {
    vec2 g = vec2( float( i ), float( j ) );
    vec2 o = hash22( n + g );
    vec2 r = g + o - f;
    float d = dot( r, r );
    if ( d < f1 ) { f2 = f1; f1 = d; } else if ( d < f2 ) { f2 = d; }
  }
  return sqrt( f2 ) - sqrt( f1 );
}
float bayer4( vec2 p ) {
  ivec2 q = ivec2( mod( p, 4.0 ) );
  int i = q.x + q.y * 4;
  float m[16] = float[16]( 0.0, 8.0, 2.0, 10.0, 12.0, 4.0, 14.0, 6.0, 3.0, 11.0, 1.0, 9.0, 15.0, 7.0, 13.0, 5.0 );
  return ( m[i] + 0.5 ) / 16.0;
}
#endif
`;
