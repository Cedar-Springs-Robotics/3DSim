# Multi-stage JDK 17 build and hardened non-root headless runtime for WPILib MAXSwerve 50 Hz NT4 simulation
FROM eclipse-temurin:17-jdk-jammy AS builder

WORKDIR /app

# Copy Gradle wrapper and build config first for layer caching
COPY gradlew gradlew.bat build.gradle settings.gradle wpilib.json ./
COPY gradle ./gradle
COPY .wpilib ./.wpilib
RUN chmod +x gradlew

# Warm up Gradle dependencies and desktop JNI native libraries before copying Java sources
RUN ./gradlew --no-daemon dependencies extractReleaseNative

# Copy Java sources, build fat JAR, and filter out bulky unused vision/GUI JNI libraries
COPY src ./src
RUN ./gradlew --no-daemon jar \
    && mkdir -p /app/jni-slim \
    && find /app/build/jni/release -maxdepth 1 -type f \
        ! -name 'libopencv_*' \
        ! -name 'libhalsim_gui*' \
        ! -name 'libcscore*' \
        ! -name 'libapriltag*' \
        -exec cp {} /app/jni-slim/ \;

FROM eclipse-temurin:17-jre-jammy AS runtime

WORKDIR /app

COPY --from=builder /app/build/libs/wpi_robot.jar /app/wpi_robot.jar
COPY --from=builder /app/jni-slim /app/jni

RUN groupadd --system --gid 10001 wpi \
    && useradd --system --uid 10001 --gid wpi --no-create-home --shell /usr/sbin/nologin wpi \
    && chown -R wpi:wpi /app

ENV LD_LIBRARY_PATH=/app/jni \
    SIM_HEADLESS=true \
    SIM_AUTO_ENABLE=true \
    NT_BIND_ADDRESS="" \
    NT4_PORT=5810 \
    NT3_PORT=1735 \
    NT_PERSIST_FILE=/tmp/networktables.json

EXPOSE 5810 1735

USER wpi:wpi

HEALTHCHECK --interval=10s --timeout=3s --start-period=15s --retries=3 \
    CMD ["/bin/bash", "-c", "exec 3<>/dev/tcp/127.0.0.1/${NT4_PORT:-5810}"]

ENTRYPOINT ["java", "-Djava.library.path=/app/jni", "-jar", "/app/wpi_robot.jar"]
