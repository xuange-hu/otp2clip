plugins {
    id("org.jetbrains.kotlin.jvm")
}

kotlin {
    // 21（与本机构建 JDK 对齐；17 在本机不存在且无 foojay 自动下载仓库）。
    // core 是纯 JVM 库，21 编译的字节码对 app 模块（Android 17 target）完全兼容。
    jvmToolchain(21)
}

dependencies {
    testImplementation(kotlin("test"))
}
