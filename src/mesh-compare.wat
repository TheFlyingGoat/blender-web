(module
  (import "env" "heap" (memory $heap 1 65536 shared))
  (memory $cache (export "cache") 768 768)
  ;; Compare whole 64-byte blocks of Blender's shared heap to a private copy.
  (func (export "equal") (param $a i32) (param $b i32) (param $size i32) (result i32)
    (local $end i32)
    (local.set $end (i32.add (local.get $a) (local.get $size)))
    (loop $more
      (if (v128.any_true
        (v128.or
          (v128.or
            (v128.xor (v128.load $heap align=4 (local.get $a)) (v128.load $cache align=4 (local.get $b)))
            (v128.xor (v128.load $heap offset=16 align=4 (local.get $a)) (v128.load $cache offset=16 align=4 (local.get $b))))
          (v128.or
            (v128.xor (v128.load $heap offset=32 align=4 (local.get $a)) (v128.load $cache offset=32 align=4 (local.get $b)))
            (v128.xor (v128.load $heap offset=48 align=4 (local.get $a)) (v128.load $cache offset=48 align=4 (local.get $b))))))
        (then (return (i32.const 0))))
      (local.set $a (i32.add (local.get $a) (i32.const 64)))
      (local.set $b (i32.add (local.get $b) (i32.const 64)))
      (br_if $more (i32.ne (local.get $a) (local.get $end))))
    (i32.const 1)))
