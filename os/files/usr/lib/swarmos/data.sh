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

# Says on the bare screen what the start is doing, so that it is not black while it works. Without the blue of the
# question for the password: the image test types the password when it sees that (os/test/boot.sh).
swarmos_say() { # <line>...
    {
        printf '\033[2J\033[H\n  \033[1mSwarmOS\033[0m\n\n'
        printf '  %s\n' "$@"
    } > /dev/console 2>/dev/null || true
}

# Runs a step of opening the saved place, and writes down how it ended and what it said. When the place can't be used,
# this is the only trace of why: warn-unsaved shows it in the running system. Gives back what the command gave back.
SWARMOS_LOG=/run/swarmos-saved-place.log
swarmos_tried() { # <what it is> <command>...
    local what=$1 said code
    shift
    said=$("$@" 2>&1)
    code=$?
    {
        printf '%s: %s\n' "$what" "$([ $code -eq 0 ] && echo done || echo "ended with $code")"
        [ -z "$said" ] || printf '%s\n' "$said" | tail -n 20 | sed 's/^/  /'
    } >> "$SWARMOS_LOG" 2>/dev/null
    return $code
}

swarmos_part_at() {
    sfdisk -d "$1" 2>/dev/null | sed -n "s/^\([^ ]*\) *: start= *$2,.*/\1/p"
}

# Whether nothing on the disk lies in the place for the account. Only reads.
swarmos_free() { # <disk> <first sector> <the sector behind the last>
    sfdisk -d "$1" 2>/dev/null | sed -n 's/.*start= *\([0-9]*\), *size= *\([0-9]*\).*/\1 \2/p' | {
        while read -r from size; do
            [ "$from" -ge "$3" ] || [ $((from + size)) -le "$2" ] || exit 1
        done
        exit 0
    }
}

swarmos_open() {
    cryptsetup open --type luks2 --key-file - "$1" "${SWARMOS_DATA##*/}" 2>/dev/null
}

# Whether the drive gives back what is written to it, all the way to its end. Some are sold as larger than they are: they
# take everything, report no error, and lose what lies behind their real size. A place on such a drive breaks at once or, worse,
# later. Only for a place that is about to be made. What lay there is put back all the same: such a drive may write the far
# places over the near ones, where the image is. Prints how far it keeps things when it does not. In whole megabytes: the dd
# of these moments takes a step for every block it passes over. A drive that starts over after an odd size is not found.
swarmos_keeps() { # <partition>
    local work blocks at k good=1 kept=0 again=
    work=$(mktemp -d) || return 1
    blocks=$(($(blockdev --getsize64 "$1") / SWARMOS_MB))
    for k in 1 2 3 4 5 6 7 8 9 10 11 12 13 14 15 16; do
        dd if="$1" of="$work/old.$k" bs=$SWARMOS_MB count=1 skip=$((blocks * k / 16 - 1)) 2>/dev/null
        dd if=/dev/urandom of="$work/new.$k" bs=$SWARMOS_MB count=1 2>/dev/null
    done
    # From the end to the start, so that what is near is right on a drive that starts over.
    for k in 16 15 14 13 12 11 10 9 8 7 6 5 4 3 2 1; do
        dd if="$work/new.$k" of="$1" bs=$SWARMOS_MB count=1 seek=$((blocks * k / 16 - 1)) conv=notrunc 2>/dev/null
    done
    # More than a drive remembers without having stored it. The place starts here, and no block above lies this near.
    dd if=/dev/urandom of="$1" bs=$SWARMOS_MB count=16 conv=notrunc 2>/dev/null
    sync
    echo 3 > /proc/sys/vm/drop_caches
    for k in 1 2 3 4 5 6 7 8 9 10 11 12 13 14 15 16; do
        at=$((blocks * k / 16 - 1))
        if [ "$(dd if="$1" bs=$SWARMOS_MB count=1 skip=$at 2>/dev/null | sha256sum)" = "$(sha256sum < "$work/new.$k")" ]; then
            [ $good -eq 0 ] || kept=$k
        else
            good=0
        fi
    done
    # A drive that starts over keeps each block, but at a second place too: its real size (1, 2, 4... GB) before it.
    at=1024
    while [ $good -eq 1 ] && [ $at -lt $((blocks - 1)) ]; do
        if [ "$(dd if="$1" bs=$SWARMOS_MB count=1 skip=$((blocks - 1 - at)) 2>/dev/null | sha256sum)" = "$(sha256sum < "$work/new.16")" ]; then
            good=0
            again=$((at / 1024))
        fi
        at=$((at * 2))
    done
    for k in 1 2 3 4 5 6 7 8 9 10 11 12 13 14 15 16; do
        dd if="$work/old.$k" of="$1" bs=$SWARMOS_MB count=1 seek=$((blocks * k / 16 - 1)) conv=notrunc 2>/dev/null
    done
    sync
    rm -rf "$work"
    if [ -n "$again" ]; then
        echo "The drive starts over after $again GB: what is written behind that lands on what was there."
    elif [ $good -eq 0 ]; then
        echo "The drive loses what is written to it, from somewhere behind $(((SWARMOS_START / SWARMOS_MB + blocks * kept / 16) / 1024)) GB on."
    fi
    [ $good -eq 1 ]
}

# The label comes last, so a stick that was pulled out half way is simply made again.
swarmos_new() {
    cryptsetup luksFormat -q --type luks2 --label SwarmOS-new --pbkdf pbkdf2 --pbkdf-force-iterations 1000 \
        --key-file "$SWARMOS_NO_PASSWORD" "$1" || return 1
    swarmos_open "$1" < "$SWARMOS_NO_PASSWORD" || return 1
    # Without these two, every table of the new place and its whole journal are written out now: a gigabyte and more
    # on a large stick, which is minutes of a black screen on a slow one. Linux fills them in later, bit by bit.
    mkfs.ext4 -q -F -E lazy_itable_init=1,lazy_journal_init=1 -L "$SWARMOS_LABEL" "$SWARMOS_DATA" &&
        cryptsetup config "$1" --label "$SWARMOS_LABEL"
}

# Asks for the password on the bare screen, with the keys of the keyboard it was chosen with.
swarmos_ask() {
    local password
    cryptsetup token export --token-id 0 "$1" 2>/dev/null |
        sed -n 's/.*"keymap" *: *"\([^"]*\)".*/\1/p' | sed 's/[\\]//g' | base64 -d | gunzip 2>/dev/null | loadkmap 2>/dev/null
    printf '\033[2J\033[H\n  \033[1;36mSwarmOS\033[0m\n\n  This SwarmOS has a password. Type it and press Enter.\n'
    # Slot 7 is the linked SWARM account's (start-password).
    ! cryptsetup luksDump "$1" 2>/dev/null | grep -q '^ *7: luks2' ||
        printf '  The password of the SWARM account you linked opens it too.\n'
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

# Writes down which snaps the old system had, before it goes: those the person added are added again (snaps). The ones
# of the image are in the list too, and are there already. If it can't be written, the account matters more.
swarmos_snaps() { # <the kept files>
    local list="$1/var/lib/swarmos/snaps" found name
    for found in "$1"/snap/*/; do
        name=${found%/}
        name=${name##*/}
        [ -d "$found" ] && [ "$name" != bin ] || continue
        case " $(echo $(cat "$list" 2>/dev/null)) " in
            *" $name "*) ;;
            *) mkdir -p "$1/var/lib/swarmos" && echo "$name" >> "$list" ;;
        esac
    done
    return 0
}

# Leaves only the person's own things when the stick was last used with another image. The files of two systems
# must never mix. It only ever removes, so a full stick is no trouble, and when it was cut off it starts again.
swarmos_only_own_things() {
    local data=/swarmos-data image
    image=$(cat /conf/uuid.conf)
    mkdir -p $data
    swarmos_tried "Opening the files" mount -t ext4 -o rw,noatime "$SWARMOS_DATA" $data || return 1
    if [ "$(cat $data/image 2>/dev/null)" = "$image" ] || {
        mkdir -p $data/upper && swarmos_snaps $data/upper &&
            swarmos_tried "Taking the older SwarmOS away" swarmos_prune $data/upper "" &&
            swarmos_tried "Clearing its workplace" rm -rf $data/work &&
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
        # A stick made by copying the image's files has one partition over all of it, so there is no place to enter.
        # That is found out by reading only. Whatever opens a disk to write, even without writing, has the computer
        # read its list of partitions again when it lets go, and for that moment they are gone: casper, which mounts
        # the image right after this, then finds no image, never looks at this stick again and gives up (check_dev).
        swarmos_free "$disk" $start $last || return 1
        # Some BIOSes start the stick only with the old-style table left as it is (Ubuntu bug 1922342).
        stash=$(mktemp)
        dd if="$disk" bs=1 skip=462 count=48 of="$stash" 2>/dev/null
        echo "start=$start, size=$((last - start))" |
            sfdisk --no-reread --wipe never --wipe-partitions never -q "$disk" -a >/dev/null 2>&1 || {
            # It had the disk open to write, so the partitions are waited for (above).
            rm -f "$stash"
            udevadm settle
            return 1
        }
        # Its own id from now on. All that were written from one image have the same (subdevices below).
        sfdisk --no-reread -q --part-uuid "$disk" 1 "$(cat /proc/sys/kernel/random/uuid)" >/dev/null 2>&1
        # The computer's own list of what to start names the second one by its id (install-disk, swarmos_update).
        [ -z "${SWARMOS_EFI_ID:-}" ] || sfdisk --no-reread -q --part-uuid "$disk" 2 "$SWARMOS_EFI_ID" >/dev/null 2>&1
        dd if="$stash" bs=1 seek=462 count=48 conv=notrunc of="$disk" 2>/dev/null
        rm "$stash"
        udevadm trigger
        udevadm settle
        part=$(swarmos_part_at "$disk" $start)
    fi
    [ -b "$part" ] && echo "$part"
}

# Whether the first version is the newer one. Both are numbers and dots of the same widths (os/build.sh).
swarmos_newer() {
    [ "$1" != "$2" ] && [ "$(printf '%s\n%s\n' "$1" "$2" | sort | tail -n 1)" = "$1" ]
}

# Whether the start of the disk reads as what was signed. Not with cmp: the one of the first moments of a start counts no
# further than 2 GB, and says of a larger image that it differs. The three read on from where the one before stopped:
# the dd of these moments would read its way through whatever it is told to skip.
swarmos_reads_as() { # <disk> <bytes> <sha256>
    local whole=$(($2 / SWARMOS_MB)) rest=$(($2 % SWARMOS_MB))
    [ "$({
        dd bs=$SWARMOS_MB count=$whole 2>/dev/null
        [ $((rest / 512)) -eq 0 ] || dd bs=512 count=$((rest / 512)) 2>/dev/null
        [ $((rest % 512)) -eq 0 ] || dd bs=1 count=$((rest % 512)) 2>/dev/null
    } < "$1" | sha256sum | cut -d' ' -f1)" = "$3" ]
}

# Writes the parts of an image to the start of the disk, one behind the other, and says how far it is.
swarmos_write() { # <disk> <folder with the parts> <megabytes in all>
    local part at=0 size from
    for part in "$2"/part.*; do
        size=$((($(stat -c %s "$part") + SWARMOS_MB - 1) / SWARMOS_MB))
        from=0
        while [ $from -lt $size ]; do
            printf '\r  Writing: %s %%  ' $(((at + from) * 100 / $3))
            # The dd of the first moments of a start knows no "1M".
            dd if="$part" of="$1" bs=$SWARMOS_MB skip=$from seek=$((at + from)) count=16 conv=notrunc 2>/dev/null || return 1
            from=$((from + 16))
        done
        at=$((at + size))
    done
    printf '\r  Writing: 100 %%  \n'
    sync
}

# Puts a newer SwarmOS in place, if install-system laid one ready in the account, and starts the computer again.
# This is the one moment for it: the account is open, nothing of the old system is in use yet, and all that works
# here is in memory. So the old one can be written over, which is what writing a newer image to the stick does too,
# and the account stays for the same reason (above). If the power fails while it writes, the drive no longer starts
# and has to be written from another computer. The account is still there then.
swarmos_update() {
    local disk=$1 data=/swarmos-data store version size sum old try=1
    grep -qw swarmos-install /proc/cmdline && return 0
    mkdir -p $data
    mount -t ext4 -o rw,noatime "$SWARMOS_DATA" $data || return 0
    store=$data/upper/var/lib/swarmos/system
    if [ ! -e $store/ready ]; then
        umount $data
        return 0
    fi
    read -r version size sum < $store/ready
    printf '\033[2J\033[H\n  \033[1;36mSwarmOS\033[0m\n\n  SwarmOS is putting its newer version in place: %s\n' "$version"
    printf '  This takes a few minutes. Please leave the computer on, and the stick in.\n\n  Looking it over...\n'
    # Only what is all there, as the list we signed said, and newer than this one. Anything else is dropped, and
    # SwarmOS starts as it is.
    if ! swarmos_newer "$version" "$(sed -n 's/^VERSION_ID="\(.*\)"$/\1/p' /usr/share/swarmos/os-release)" ||
        ! [ "$size" -gt 0 ] || ! [ "$size" -lt $((SWARMOS_START - 64 * SWARMOS_MB)) ] ||
        [ "$(cat $store/part.* | wc -c)" != "$size" ] ||
        [ "$(cat $store/part.* | sha256sum | cut -d' ' -f1)" != "$sum" ]; then
        rm -rf $store
        sync
        umount $data
        printf '\033[2J\033[H'
        return 0
    fi
    old=$(sfdisk --part-uuid "$disk" 2 2>/dev/null)
    while :; do
        if swarmos_write "$disk" $store $(((size + SWARMOS_MB - 1) / SWARMOS_MB)); then
            printf '  Reading it back...\n'
            echo 3 > /proc/sys/vm/drop_caches
            swarmos_reads_as "$disk" "$size" "$sum" && break
        fi
        if [ $try -ge 3 ]; then
            umount $data
            printf '\n  This drive does not take it: what was written cannot be read back.\n'
            printf '  Press Enter to try again. If it stays like this, write SwarmOS to this drive from another\n'
            printf '  computer, as the first time. Your account stays.\n'
            read -r try
            reboot -f
            sleep 60
        fi
        try=$((try + 1))
        printf '  Once more.\n'
    done
    SWARMOS_EFI_ID=$old swarmos_enter "$disk" >/dev/null
    rm -rf $store
    sync
    umount $data
    cryptsetup close "${SWARMOS_DATA##*/}"
    sync
    printf '\n  Done. SwarmOS starts again.\n'
    sleep 3
    reboot -f
    sleep 60
}

# Casper calls this with the disk it found the image on, and with nothing of it mounted.
find_or_create_persistent_partition() {
    local part
    part=$(swarmos_enter "$1") || return 0
    # From here on, warn-unsaved in the running system tells why nothing is kept.
    echo damaged > /run/swarmos-unsaved
    # What can't be read must not be taken for an empty stick.
    swarmos_tried "Reading the drive" dd if="$part" of=/dev/null bs=65536 count=256 || return 0
    if grep -qw swarmos-erase /proc/cmdline ||
        [ "$(cryptsetup luksDump "$part" 2>/dev/null | sed -n 's/^Label:[[:space:]]*//p')" != "$SWARMOS_LABEL" ]; then
        swarmos_say "This is the first start from this drive." "SwarmOS is trying whether the drive keeps what is written to it. This takes a minute, longer on a slow stick."
        if ! swarmos_tried "Trying the drive" swarmos_keeps "$part"; then
            echo loses > /run/swarmos-unsaved
            return 0
        fi
        swarmos_say "This is the first start from this drive." "SwarmOS is making the place where your account is kept. This takes a moment."
        swarmos_tried "Making the place" swarmos_new "$part" || return 0
    elif ! swarmos_open "$part" < "$SWARMOS_NO_PASSWORD"; then
        if ! swarmos_ask "$part" < /dev/console > /dev/console; then
            echo locked > /run/swarmos-unsaved
            return 0
        fi
    fi
    # A stick that was pulled out is put right first.
    swarmos_tried "Looking the files over" e2fsck -p "$SWARMOS_DATA" || [ $? -lt 4 ] ||
        swarmos_tried "Putting them right" e2fsck -y "$SWARMOS_DATA"
    swarmos_update "$1" < /dev/console > /dev/console 2>&1
    if ! swarmos_only_own_things; then
        # What Linux itself says of the drive, such as places that can't be read.
        swarmos_tried "The last words of Linux" sh -c 'dmesg | tail -n 20'
        cryptsetup close swarmos-data
        return 0
    fi
    rm /run/swarmos-unsaved
    # Read by find_cow_device below, and in the running system.
    echo "$part" > /run/swarmos-part
    swarmos_say "SwarmOS is starting. Your account is open." "The desktop comes in a moment. From a stick, the first start takes longest."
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

# In the first moments of a start, and once: casper reads this file several times.
if [ -e /scripts/casper ] && [ ! -e /run/swarmos-starting ]; then
    : > /run/swarmos-starting
    swarmos_say "SwarmOS is starting." "This takes a moment, longer from a slow stick."
fi
