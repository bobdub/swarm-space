# SwarmOS: where the account is kept. The initramfs reads this after casper's own functions and it takes the place of
# some of them (os/build.sh). install-disk uses it too, in the running system, so it keeps to what both shells know.
#
# Casper makes its partition right behind the image and gives it a common name. Writing a larger image would run over
# it, and any disk in the computer with that name would be used. Ours has a fixed place far behind the image, on the
# drive SwarmOS started from and no other. Writing a newer image leaves that place alone and only forgets the
# partition, which is entered again at the next start.
#
# The partition is always encrypted (LUKS). Until the person chooses a password, the one in SWARMOS_NO_PASSWORD opens
# it, which is no secret. Choosing one only swaps the key (start-password), so it takes a moment however much is kept.

SWARMOS_LABEL=SwarmOS-data
SWARMOS_DATA=/dev/mapper/swarmos-data
SWARMOS_NO_PASSWORD=/usr/share/swarmos/no-password
SWARMOS_MB=$((1024 * 1024))
# os/build.sh refuses to make an image that reaches this far. Moving it strands every account.
SWARMOS_START=$((3 * 1024 * SWARMOS_MB))
# What stays when the image is another one. The rest belongs to the system and comes from the new image.
SWARMOS_KEPT="home etc/NetworkManager/system-connections etc/localtime etc/timezone etc/machine-id var/lib/swarmos"

swarmos_part_at() {
    sfdisk -d "$1" 2>/dev/null | sed -n "s/^\([^ ]*\) *: start= *$2,.*/\1/p"
}

swarmos_open() {
    cryptsetup open --type luks2 --key-file - "$1" "${SWARMOS_DATA##*/}" 2>/dev/null
}

# The label comes last, so a stick that was pulled out half way is simply made again.
swarmos_new() {
    cryptsetup luksFormat -q --type luks2 --label SwarmOS-new --pbkdf pbkdf2 --pbkdf-force-iterations 1000 \
        --key-file "$SWARMOS_NO_PASSWORD" "$1" || return 1
    swarmos_open "$1" < "$SWARMOS_NO_PASSWORD" || return 1
    mkfs.ext4 -q -F -L "$SWARMOS_LABEL" "$SWARMOS_DATA" && cryptsetup config "$1" --label "$SWARMOS_LABEL"
}

# Asks for the password on the bare screen, with the keys of the keyboard it was chosen with.
swarmos_ask() {
    local password
    cryptsetup token export --token-id 0 "$1" 2>/dev/null |
        sed -n 's/.*"keymap" *: *"\([^"]*\)".*/\1/p' | sed 's/[\\]//g' | base64 -d | gunzip 2>/dev/null | loadkmap 2>/dev/null
    printf '\033[2J\033[H\n  \033[1;36mSwarmOS\033[0m\n\n  This SwarmOS has a password. Type it and press Enter.\n'
    printf '  Nothing shows while you type.\n\n  To start without your account, press only Enter. Then nothing is saved.\n'
    while :; do
        printf '\n  Password: '
        IFS= read -rs password || return 1
        printf '\n'
        [ -n "$password" ] || return 1
        printf '  One moment...\n'
        printf %s "$password" | swarmos_open "$1" && break
        printf '  That is not the password.\n'
    done
    : > /run/swarmos-password
    printf '\033[2J\033[H'
}

# Removes from a folder of the old system what is not the person's own. What is stays where it is, untouched.
swarmos_prune() { # <the kept files> <folder in there, empty or with a / at its end>
    local found path kept
    for found in "$1/$2"* "$1/$2".[!.]* "$1/$2"..?*; do
        [ -e "$found" ] || [ -L "$found" ] || continue
        path=${found#"$1/"}
        for kept in $SWARMOS_KEPT; do
            case $kept in
                "$path") continue 2 ;;
                "$path"/*) swarmos_prune "$1" "$path/" || return 1; continue 2 ;;
            esac
        done
        rm -rf "$found" || return 1
    done
}

# Leaves only the person's own things when the stick was last used with another image. The files of two systems
# must never mix. It only ever removes, so a full stick is no trouble, and when it was cut off it starts again.
swarmos_only_own_things() {
    local data=/swarmos-data image
    image=$(cat /conf/uuid.conf)
    mkdir -p $data
    mount -t ext4 -o rw,noatime "$SWARMOS_DATA" $data || return 1
    if [ "$(cat $data/image 2>/dev/null)" = "$image" ] || {
        mkdir -p $data/upper && swarmos_prune $data/upper "" && rm -rf $data/work &&
            # Has the browser the person updated to put back, if the one in the image is older (swarmos-browser.service).
            { [ ! -d $data/upper/var/lib/swarmos/browser ] || touch $data/upper/var/lib/swarmos/browser/check; } &&
            sync && echo "$image" > $data/image
    }; then
        umount $data
    else
        umount $data
        return 1
    fi
}

# Prints the partition for the account on this disk, and enters it first if there is none or an image was written over
# the list. A disk that is too small has none.
swarmos_enter() {
    local disk=$1 sector start last part stash
    udevadm settle
    sector=$(blockdev --getss "$disk")
    start=$((SWARMOS_START / sector))
    # Programs that write images clear the end of a stick too.
    last=$(($(blockdev --getsize64 "$disk") / sector - 16 * SWARMOS_MB / sector))
    [ $((last - start)) -ge $((512 * SWARMOS_MB / sector)) ] || return 1

    part=$(swarmos_part_at "$disk" $start)
    if [ -z "$part" ]; then
        # Some BIOSes start the stick only with the old-style table left as it is (Ubuntu bug 1922342).
        stash=$(mktemp)
        dd if="$disk" bs=1 skip=462 count=48 of="$stash" 2>/dev/null
        echo "start=$start, size=$((last - start))" |
            sfdisk --no-reread --wipe never --wipe-partitions never -q "$disk" -a >/dev/null 2>&1 || return 1
        # Its own id from now on. All that were written from one image have the same (subdevices below).
        sfdisk --no-reread -q --part-uuid "$disk" 1 "$(cat /proc/sys/kernel/random/uuid)" >/dev/null 2>&1
        dd if="$stash" bs=1 seek=462 count=48 conv=notrunc of="$disk" 2>/dev/null
        rm "$stash"
        udevadm trigger
        udevadm settle
        part=$(swarmos_part_at "$disk" $start)
    fi
    [ -b "$part" ] && echo "$part"
}

# Casper calls this with the disk it found the image on, and with nothing of it mounted.
find_or_create_persistent_partition() {
    local part
    part=$(swarmos_enter "$1") || return 0
    # What can't be read must not be taken for an empty stick.
    dd if="$part" of=/dev/null bs=65536 count=256 2>/dev/null || return 0

    # From here on, warn-unsaved in the running system tells why nothing is kept.
    echo damaged > /run/swarmos-unsaved
    if grep -qw swarmos-erase /proc/cmdline ||
        [ "$(cryptsetup luksDump "$part" 2>/dev/null | sed -n 's/^Label:[[:space:]]*//p')" != "$SWARMOS_LABEL" ]; then
        swarmos_new "$part" || return 0
    elif ! swarmos_open "$part" < "$SWARMOS_NO_PASSWORD"; then
        if ! swarmos_ask "$part" < /dev/console > /dev/console; then
            echo locked > /run/swarmos-unsaved
            return 0
        fi
    fi
    # A stick that was pulled out is put right first.
    e2fsck -p "$SWARMOS_DATA" >/dev/null 2>&1 || [ $? -lt 4 ] || e2fsck -y "$SWARMOS_DATA" >/dev/null 2>&1
    if ! swarmos_only_own_things; then
        cryptsetup close swarmos-data
        return 0
    fi
    rm /run/swarmos-unsaved
    # Read by find_cow_device below, and in the running system.
    echo "$part" > /run/swarmos-part
}

find_cow_device() {
    [ "$1" = "$(root_persistence_label)" ] && [ -e /run/swarmos-part ] && echo "$SWARMOS_DATA"
}

# Casper asks this for the places on a disk where the image could be, and takes the first image that fits. With SwarmOS
# on a stick and on the computer's disk that may be the wrong one, so grub passes along which drive it came from.
# After a while any will do.
subdevices() {
    local from dev found=
    from=$(sed -n 's/.*swarmos-from=\([0-9A-Fa-f-]*\).*/\1/p' /proc/cmdline)
    if [ -n "$from" ] && [ "$(cut -d. -f1 /proc/uptime)" -lt 60 ]; then
        sfdisk -d "$(sys2dev "$1")" 2>/dev/null | grep -qi "uuid=$from" || return 0
    fi
    for dev in "$1"/* "$1"; do
        [ ! -e "$dev/dev" ] || found="$found $dev"
    done
    echo $found
}

# As casper's, without a complaint on the screen for every empty card reader.
get_fstype() {
    blkid -s TYPE -o value "$1" 2>/dev/null
}
