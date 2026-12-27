"""Makes dvd.tar.gz and blu-ray.tar.gz: two tiny discs for the tests, without copyrighted content.
Also dvd-image.tar.gz, with an image of the first one.

Each has a red trailer of 5 seconds and then a blue movie of 30 seconds, with
three chapters and silent sound. Run it on Linux with ffmpeg, dvdauthor
and genisoimage installed; it is needed only to change the discs. The Blu-ray files are written
here byte by byte, because no free program in Ubuntu makes them.
"""

import json
import os
import shutil
import struct
import subprocess
import tempfile

HERE = os.path.dirname(os.path.abspath(__file__))
PARTS = [("red", 5), ("blue", 30)]
VIDEO, AUDIO, PROGRAM = 0x1011, 0x1100, 0x0100
H264, AC3 = 0x1B, 0x81


def run(*command, **options):
    return subprocess.run(command, check=True, capture_output=True, text=True, **options).stdout


def pack(name, folder):
    # The same bytes every time: no dates, and no owner.
    run(
        *"tar --sort=name --mtime=@0 --owner=0 --group=0 --numeric-owner -c".split(),
        *("-f", f"{name}.tar", folder),
    )
    run("gzip", "-n9", f"{name}.tar")
    shutil.move(f"{name}.tar.gz", os.path.join(HERE, f"{name}.tar.gz"))


def make_image():
    # Both file systems of a DVD, as on a real one.
    run(*"genisoimage -quiet -dvd-video -udf -V DVD -o dvd.iso .".split())
    pack("dvd-image", "dvd.iso")


def make_dvd():
    for number, (color, seconds) in enumerate(PARTS):
        run(
            *f"ffmpeg -v error -y -f lavfi -i color={color}:s=352x240:r=30000/1001".split(),
            *f"-f lavfi -i anullsrc=r=48000:cl=mono -t {seconds} -target ntsc-dvd".split(),
            *"-s 352x240 -b:v 100k -maxrate 200k -bufsize 224k -g 15 -c:a mp2 -b:a 64k".split(),
            f"{number}.mpg",
        )
    with open("dvd.xml", "w") as file:
        file.write(
            """<dvdauthor><vmgm><fpc>jump title 1;</fpc></vmgm><titleset><titles>
            <video format="ntsc" aspect="4:3" resolution="352x240"/>
            <pgc><vob file="0.mpg"/><post>jump title 2;</post></pgc>
            <pgc><vob file="1.mpg" chapters="0,10,20"/><post>exit;</post></pgc>
            </titles></titleset></dvdauthor>"""
        )
    run("dvdauthor", "-o", "dvd", "-x", "dvd.xml", env={**os.environ, "VIDEO_FORMAT": "NTSC"})
    os.chdir("dvd")
    pack("dvd", "VIDEO_TS")
    make_image()
    os.chdir("..")


def big(layout, *values):
    return struct.pack(">" + layout, *values)


def sized(data):
    return big("I", len(data)) + data


def write(path, data):
    with open(os.path.join("BDMV", path), "wb") as file:
        file.write(data)


def make_clip(number, color, seconds):
    name = f"{number:05}"
    stream = f"BDMV/STREAM/{name}.m2ts"
    run(
        *f"ffmpeg -v error -y -f lavfi -i color={color}:s=1280x720:r=24".split(),
        *f"-f lavfi -i anullsrc=r=48000:cl=stereo -t {seconds} -c:v libx264 -level 4.1".split(),
        *"-pix_fmt yuv420p -g 24 -bf 0 -x264-params bluray-compat=1:slices=4".split(),
        *f"-c:a ac3 -b:a 96k -streamid 0:{VIDEO} -streamid 1:{AUDIO}".split(),
        *f"-mpegts_pmt_start_pid {PROGRAM} -mpegts_m2ts_mode 1 -f mpegts {stream}".split(),
    )
    show = "ffprobe -v error -select_streams v -show_entries packet=pts,pos,flags -of json"
    packets = json.loads(run(*show.split(), stream))["packets"]
    # Times on a Blu-ray count 45,000 in a second, and places count packets of 192 bytes.
    start, end = packets[0]["pts"] // 2, (packets[-1]["pts"] + 3750) // 2
    size = os.path.getsize(stream) // 192
    keys = [(p["pts"] // 2, int(p["pos"]) // 192) for p in packets if "K" in p["flags"]]

    clip = big("HBBIII", 0, 1, 1, 0, 500_000, size) + bytes(128)
    clip += big("HB", 30, 0x80) + b"HDMV" + bytes(25)
    sequence = big("BB", 0, 1) + big("IBB", 0, 1, 0) + big("HIII", VIDEO, 0, start, end)
    program = big("BB", 0, 1) + big("IHBB", 0, PROGRAM, 2, 0)
    program += big("HBBBB", VIDEO, 21, H264, 0x51, 0x30) + bytes(18)
    program += big("HBBB", AUDIO, 21, AC3, 0x31) + b"eng" + bytes(16)
    # The place of each key frame, split into a coarse and a fine part.
    coarse, fine = [], []
    for index, (time, place) in enumerate(keys):
        part = (time >> 18, place >> 17)
        if not coarse or coarse[-1][0] != part:
            coarse.append((part, index, place))
        fine.append(1 << 28 | (time >> 8 & 0x7FF) << 17 | place & 0x1FFFF)
    counts = 1 << 34 | len(coarse) << 18 | len(fine)
    places = big("HBBH", 1, 0, 1, VIDEO) + counts.to_bytes(6, "big") + big("I", 14)
    places += big("I", 4 + 8 * len(coarse))
    places += b"".join(big("II", i << 14 | part[0], place) for part, i, place in coarse)
    places += b"".join(big("I", entry) for entry in fine)
    sections = [sized(clip), sized(sequence), sized(program), sized(places)]
    starts = [40 + sum(map(len, sections[:n])) for n in range(1, 5)]
    head = b"HDMV0200" + big("IIIII", *starts, 0) + bytes(12)
    write(f"CLIPINF/{name}.clpi", head + b"".join(sections) + sized(b""))

    streams = big("HBBBBBBB", 0, 1, 1, 0, 0, 0, 0, 0) + bytes(5)
    streams += big("BBH", 9, 1, VIDEO) + bytes(6) + big("BBB", 5, H264, 0x51) + bytes(3)
    streams += big("BBH", 9, 1, AUDIO) + bytes(6) + big("BBB", 5, AC3, 0x31) + b"eng"
    item = name.encode() + b"M2TS" + big("HBII", 1, 0, start, end) + bytes(8) + bytes(4)
    item += big("H", len(streams)) + streams
    options = big("IBBH", 14, 0, 1, 0) + bytes(10)
    playlist = sized(big("HHH", 0, 1, 0) + big("H", len(item)) + item)
    chapters = [start + second * 45_000 for second in range(0, seconds, 10)]
    marks = big("H", len(chapters))
    marks += b"".join(big("BBHIHI", 0, 1, 0, time, 0xFFFF, 0) for time in chapters)
    first = 40 + len(options)
    head = b"MPLS0200" + big("III", first, first + len(playlist), 0) + bytes(20)
    write(f"PLAYLIST/{name}.mpls", head + options + playlist + sized(marks))


def make_blu_ray():
    for folder in ("PLAYLIST", "CLIPINF", "STREAM"):
        os.makedirs(f"BDMV/{folder}")
    for number, part in enumerate(PARTS):
        make_clip(number, *part)

    def runs(program):
        return big("IHHI", 0x40000000, 0, program, 0)

    # What starts first, the menu, and the titles.
    index = sized(runs(0) + runs(1) + big("H", 2) + runs(0) + runs(1))
    write("index.bdmv", b"INDX0200" + big("II", 78, 0) + bytes(24) + sized(bytes(34)) + index)

    def plays(*playlists):
        commands = b"".join(big("III", 0x22800000, number, 0) for number in playlists)
        # And then starts over, because VLC hangs on a disc whose program just ends.
        commands += big("III", 0x21800000, 0, 0)
        return big("HH", 0x8000, len(playlists) + 1) + commands

    programs = sized(big("IH", 0, 2) + plays(0, 1) + plays(1))
    write("MovieObject.bdmv", b"MOBJ0200" + big("I", 0) + bytes(28) + programs)
    pack("blu-ray", "BDMV")


with tempfile.TemporaryDirectory() as folder:
    os.chdir(folder)
    make_dvd()
    make_blu_ray()
