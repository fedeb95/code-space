plugins {
    id("org.jetbrains.kotlin.jvm") version "2.2.20"
    id("org.jetbrains.intellij.platform") version "2.20.1"
}

group = "dev.codespace"
version = "0.2.0"

repositories {
    mavenCentral()
    intellijPlatform {
        defaultRepositories()
    }
}

dependencies {
    intellijPlatform {
        intellijIdea("2025.3")
        bundledPlugin("com.intellij.java")
    }
}

kotlin {
    jvmToolchain(21)
}

intellijPlatform {
    pluginConfiguration {
        ideaVersion {
            sinceBuild = "253"
        }
    }
}

// Il viewer (HTML/JS) viene dal monorepo: `npm run build` nella radice lo copia
// in src/main/resources/viewer. Senza, il plugin non avrebbe nulla da mostrare.
val checkViewer by tasks.registering {
    val viewer = layout.projectDirectory.file("src/main/resources/viewer/viewer.js")
    doLast {
        if (!viewer.asFile.exists()) {
            throw GradleException("Viewer mancante: esegui `npm install && npm run build` nella radice del monorepo.")
        }
    }
}
tasks.named("processResources") { dependsOn(checkViewer) }
