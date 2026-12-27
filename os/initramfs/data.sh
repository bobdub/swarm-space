
# SwarmOS: where the account is kept. os/build.sh puts this at the end of casper's helper functions
# (scripts/casper-helpers), where it takes the place of two of them.
#
# Casper makes its partition right behind the image and gives it a common name. Writing a larger image would
# run over it, and any disk in the computer with that name would be used. Ours has a fixed place far behind the
# image, on the stick SwarmOS started from and no other. Writing a newer image leaves that place alone and only
# forgets the partition, which is entered again at the next start.

SWARMOS_LABEL=SwarmOS-data
SWARMOS_MB=$((1024 * 1024))
# os/build.sh refuses to make an image that reaches this far. Moving it strands every account.
SWARMOS_START=$((3 * 1024 * SWARMOS_MB))
# What stays when the image is another one. The rest belongs to the system and comes from the new image.
SWARMOS_KEPT="home etc/NetworkManager/system-connections etc/localtime etc/timezone etc/machine-id var/lib/swarmos"

swarmos_part_at() {
    sfdisk -d "$1" 2>/dev/null | sed -n "s/^\([^ ]*\) *: start= *$2,.*/\1/p"
}

swarmos_is_ours() {
    [ "$(blkid -p -o value -s LABEL "$1" 2>/dev/null)" = "$SWARMOS_LABEL" ]
}

# Leaves only the person's own things when the stick was last used with another image. The files of two systems
# must never mix. It can be cut off anywhere: `old` is there until all of them have moved.
swarmos_only_own_things() {
    local data=/swarmos-data image kept
    image=$(cat /conf/uuid.conf)
    mkdir -p $data
    mount -t ext4 -o rw,noatime "$1" $data || return 1
    if [ -d $data/upper ] && [ ! -d $data/old ] && [ "$(cat $data/image 2>/dev/null)" != "$image" ]; then
        mv $data/upper $data/old
    fi
    mkdir -p $data/upper
    if [ -d $data/old ]; then
        for kept in $SWARMOS_KEPT; do
            [ -e "$data/old/$kept" ] || [ -L "$data/old/$kept" ] || continue
            mkdir -p "$(dirname "$data/upper/$kept")"
            mv "$data/old/$kept" "$data/upper/$kept"
        done
        # Has the browser the person updated to put back, if the one in the image is older (swarmos-browser.service).
        [ ! -d $data/upper/var/lib/swarmos/browser ] || touch $data/upper/var/lib/swarmos/browser/check
        echo "$image" > $data/image
        sync
        rm -rf $data/old $data/work
    fi
    echo "$image" > $data/image
    umount $data
}

# Casper calls this with the disk it found the image on, and with nothing of it mounted.
find_or_create_persistent_partition() {
    local disk=$1 sector start last part stash=/tmp/swarmos-mbr
    udevadm settle
    sector=$(blockdev --getss "$disk")
    start=$((SWARMOS_START / sector))
    # Programs that write images clear the end of a stick too.
    last=$(($(blockdev --getsize64 "$disk") / sector - 16 * SWARMOS_MB / sector))
    # Too small a stick keeps nothing, and warn-unsaved says so.
    [ $((last - start)) -ge $((512 * SWARMOS_MB / sector)) ] || return 0

    part=$(swarmos_part_at "$disk" $start)
    if [ -z "$part" ]; then
        # Some BIOSes start the stick only with the old-style table left as it is (Ubuntu bug 1922342).
        dd if="$disk" bs=1 skip=462 count=48 of=$stash 2>/dev/null
        echo "start=$start, size=$((last - start))" |
            sfdisk --no-reread --wipe never --wipe-partitions never -q "$disk" -a >/dev/null 2>&1 || return 0
        dd if=$stash bs=1 seek=462 count=48 conv=notrunc of="$disk" 2>/dev/null
        udevadm trigger
        udevadm settle
        part=$(swarmos_part_at "$disk" $start)
    fi
    [ -b "$part" ] || return 0

    if grep -qw swarmos-erase /proc/cmdline; then
        mkfs.ext4 -q -F -L "$SWARMOS_LABEL" "$part" >/dev/null 2>&1 || return 0
    elif swarmos_is_ours "$part"; then
        # A stick that was pulled out is put right first.
        e2fsck -p "$part" >/dev/null 2>&1 || [ $? -lt 4 ] || e2fsck -y "$part" >/dev/null 2>&1
    else
        # Nothing there, or its first block is damaged: then the spare one still brings the account back.
        e2fsck -y -b 32768 "$part" >/dev/null 2>&1
        swarmos_is_ours "$part" || mkfs.ext4 -q -F -L "$SWARMOS_LABEL" "$part" >/dev/null 2>&1 || return 0
    fi
    swarmos_only_own_things "$part" || return 0
    # Read by find_cow_device below, and in the running system by warn-unsaved.
    echo "$part" > /run/swarmos-data
}

find_cow_device() {
    [ "$1" = "$(root_persistence_label)" ] && cat /run/swarmos-data 2>/dev/null
}
