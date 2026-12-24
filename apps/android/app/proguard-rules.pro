# Capacitor 플러그인과 브리지 메서드는 리플렉션으로 찾으므로 이름과 애노테이션을 유지한다.
-keepattributes *Annotation*,RuntimeVisibleAnnotations,Signature
-keep class com.getcapacitor.** { *; }
-keep @com.getcapacitor.annotation.CapacitorPlugin class * extends com.getcapacitor.Plugin {
    <init>(...);
    @com.getcapacitor.PluginMethod <methods>;
    @com.getcapacitor.annotation.ActivityCallback <methods>;
    @com.getcapacitor.annotation.PermissionCallback <methods>;
}
-keep class com.example.scoreboard.MainActivity { <init>(...); }
-keep class com.example.scoreboard.CaptureService { <init>(...); }
