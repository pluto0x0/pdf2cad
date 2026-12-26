"""Metric internal threads. All diameters and pitches are in millimetres."""
import math

# Common ISO 261 coarse series. Never extrapolate an unspecified pitch.
COARSE = {
    1:.25, 1.1:.25, 1.2:.25, 1.4:.3, 1.6:.35, 1.8:.35,
    2:.4, 2.2:.45, 2.5:.45, 3:.5, 3.5:.6, 4:.7, 4.5:.75, 5:.8,
    6:1, 7:1, 8:1.25, 9:1.25, 10:1.5, 11:1.5, 12:1.75, 14:2, 16:2,
    18:2.5, 20:2.5, 22:2.5, 24:3, 27:3, 30:3.5, 33:3.5, 36:4, 39:4,
    42:4.5, 45:4.5, 48:5, 52:5, 56:5.5, 60:5.5, 64:6, 68:6,
}

# CADFlow drawing defaults for coarse threads only. These are neither ISO
# basic minor diameters nor evidence of a drill callout on the drawing.
COARSE_BORE = {
    3: 2.5, 4: 3.5, 5: 4.3, 6: 5.2, 8: 6.9,
    10: 8.7, 12: 10.4, 14: 12.2, 16: 14.1, 20: 17.8,
}


def metric_thread(major, pitch=0, drill=0):
    if not 1 <= major <= 300:
        raise ValueError('公制螺纹公称直径超出支持范围。')
    explicit = bool(pitch)
    if not explicit:
        if major not in COARSE:
            raise ValueError('无法确定该 M 孔的粗牙螺距，请核对原图并指定螺距。')
        pitch = COARSE[major]
    if not .05 <= pitch <= COARSE.get(major, min(8, major/3)):
        raise ValueError('M 孔螺距异常，请核对规格。')
    # ISO 724 basic internal minor diameter D1 = D - 5/4 H.
    minor = round(major - 5*math.sqrt(3)/8*pitch, 3)
    if drill and not major-1.5*pitch < drill < major:
        raise ValueError('螺纹孔的底孔直径与公称直径、螺距不符，请核对标注。')
    def mm(z):
        return ('%.6f' % z).rstrip('0').rstrip('.')
    name = 'M'+mm(major)+('×'+mm(pitch) if explicit else '')
    default = COARSE_BORE.get(major) if pitch == COARSE.get(major) else None
    return dict(major=major, pitch=pitch, minor=minor, drill=drill, designation=name,
                inner=drill or default or minor,
                inner_source='drill' if drill else 'table' if default else 'minor')
