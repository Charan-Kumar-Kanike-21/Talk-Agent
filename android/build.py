"""Build and verify Relay without Gradle. See README.md."""
import argparse
from getpass import getpass
import os
from pathlib import Path
from shutil import copyfile
from subprocess import run
import tempfile
import zipfile

src = Path(__file__).resolve().parent
p = argparse.ArgumentParser()
p.add_argument("--jdk", type=Path, default=os.getenv("JAVA_HOME"))
p.add_argument("--platform", type=Path, help="Directory containing android.jar")
p.add_argument("--tools", type=Path, help="Android build-tools directory")
p.add_argument("--assets", type=Path, default=src.parent/"public")
p.add_argument("--keystore", type=Path, required=True)
p.add_argument("--out", type=Path, required=True)
p.add_argument("--generate-key", action="store_true")
args = p.parse_args()
sdk = Path(os.getenv("ANDROID_HOME", "."))
tools = args.tools or sdk/"build-tools"/"36.0.0"
jar = (args.platform or sdk/"platforms"/"android-36")/"android.jar"
exe = ".exe" if os.name == "nt" else ""
if not args.jdk:
    p.error("Set JAVA_HOME or supply --jdk")
jdk = args.jdk/"bin"
java = jdk/("java"+exe)
aapt = tools/("aapt2"+exe)
zipalign = tools/("zipalign"+exe)
if not all(f.exists() for f in [java, aapt, zipalign, jar, args.assets/"index.html"]):
    p.error("Check your JDK, Android SDK, build tools and public/index.html paths")
if args.generate_key == args.keystore.exists():
    p.error("Supply an existing Relay keystore or choose a NEW file with --generate-key")
secret = os.getenv("RELAY_KEY_PASSWORD") or getpass("Signing password: ")
if len(secret)<8:
    p.error("Please use at least eight characters for the password")
sign_env = dict(os.environ, RELAY_KEY_PASSWORD=secret)

def invoke(*cmd, env=None):
    run([str(s) for s in cmd], check=True, env=env)

if args.generate_key:
    invoke(jdk/("keytool"+exe), "-genkeypair", "-keystore", args.keystore,
           "-storetype","PKCS12","-alias","relay","-keyalg","RSA","-keysize","3072",
           "-validity","10000","-dname","CN=Relay Personal App",
           "-storepass:env","RELAY_KEY_PASSWORD","-noprompt",env=sign_env)

args.out.parent.mkdir(parents=True,exist_ok=True)
with tempfile.TemporaryDirectory(dir=args.out.parent) as tmp:
    b = Path(tmp)
    for part in ["classes","dex","gen"]:
        (b/part).mkdir()
    invoke(aapt, "compile", "--dir", src/"res", "-o", b/"assets.zip")
    invoke(aapt, "link", "-I",jar, "--manifest",src/"AndroidManifest.xml", "--java", b/"gen",
           "-A", args.assets, "-0","mp3", "-0","wav", "-0","m4a","-0","ogg",
           "-o", b/"base.apk", b/"assets.zip")
    invoke(jdk/("javac"+exe), "-encoding", "UTF-8","--release","8",
           "-classpath",jar,"-d",b/"classes",*list((src/"src").glob("*.java")),
           *list((b/"gen").rglob("*.java")))
    invoke(java,"-cp", tools/"lib"/"d8.jar", "com.android.tools.r8.D8", "--release",
           "--min-api","26","--lib",jar,"--output",b/"dex",*list((b/"classes").rglob("*.class")))
    with zipfile.ZipFile(b/"base.apk","a") as app:
        app.write(b/"dex"/"classes.dex","classes.dex",compress_type=zipfile.ZIP_DEFLATED)
    invoke(zipalign,"-f","4",b/"base.apk",b/"aligned.apk")
    signer = [java,"-jar",tools/"lib"/"apksigner.jar"]
    invoke(*signer,"sign","--ks",args.keystore,"--ks-key-alias","relay",
           "--ks-pass","env:RELAY_KEY_PASSWORD","--v4-signing-enabled","false",
           "--out",b/"Relay.apk",b/"aligned.apk",env=sign_env)
    invoke(*signer,"verify","--verbose","--print-certs",b/"Relay.apk")
    invoke(zipalign,"-c","4",b/"Relay.apk")
    invoke(aapt,"dump","badging",b/"Relay.apk")
    with zipfile.ZipFile(b/"Relay.apk") as app:
        if app.testzip() is not None:
            raise RuntimeError("Archive integrity check failed")
        for asset in args.assets.rglob("*"):
            if asset.is_file() and not any(part.startswith(".") for part in asset.relative_to(args.assets).parts):
                name = "assets/"+asset.relative_to(args.assets).as_posix()
                if asset.read_bytes() != app.read(name):
                    raise RuntimeError("Asset mismatch: "+name)
    copyfile(b/"Relay.apk",args.out)
print("Verified", args.out)
