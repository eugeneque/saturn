// Мост к системному «Сейчас играет» (MediaRemote).
// С macOS 15.4 MediaRemote отвечает только процессам Apple, поэтому библиотеку загружает /usr/bin/perl
// (см. MusicHub.swift), а она пишет JSON-строки в stdout и принимает команды из stdin.
#import <Foundation/Foundation.h>
#include <dlfcn.h>
#include <stdio.h>
#include <stdlib.h>
#include <pthread.h>
#include "MusicBridge.h"

typedef void (*MRGetInfo)(dispatch_queue_t, void (^)(NSDictionary *));
typedef void (*MRGetBool)(dispatch_queue_t, void (^)(BOOL));
typedef void (*MRGetPid)(dispatch_queue_t, void (^)(int));
typedef void (*MRRegister)(dispatch_queue_t);
typedef Boolean (*MRSend)(int, NSDictionary *);

static MRGetInfo getInfo;
static MRGetBool getPlaying;
static MRGetPid getPid;
static MRSend sendCommand;
static dispatch_queue_t queue;
static NSString *lastArtwork;
static NSString *lastLine;

static id num(id v) { return [v isKindOfClass:NSNumber.class] ? v : NSNull.null; }
static id str(id v) { return [v isKindOfClass:NSString.class] ? v : NSNull.null; }

static void write_line(NSDictionary *d) {
    NSData *json = [NSJSONSerialization dataWithJSONObject:d options:0 error:nil];
    if (!json) return;
    fwrite(json.bytes, 1, json.length, stdout);
    fputc('\n', stdout);
    fflush(stdout);
}

static void emit(void) {
    getInfo(queue, ^(NSDictionary *info) {
        getPlaying(queue, ^(BOOL playing) {
            getPid(queue, ^(int pid) {
                NSMutableDictionary *d = [NSMutableDictionary dictionary];
                d[@"title"] = str(info[@"kMRMediaRemoteNowPlayingInfoTitle"]);
                d[@"artist"] = str(info[@"kMRMediaRemoteNowPlayingInfoArtist"]);
                d[@"album"] = str(info[@"kMRMediaRemoteNowPlayingInfoAlbum"]);
                d[@"duration"] = num(info[@"kMRMediaRemoteNowPlayingInfoDuration"]);
                d[@"elapsed"] = num(info[@"kMRMediaRemoteNowPlayingInfoElapsedTime"]);
                d[@"rate"] = num(info[@"kMRMediaRemoteNowPlayingInfoPlaybackRate"]);
                NSDate *ts = info[@"kMRMediaRemoteNowPlayingInfoTimestamp"];
                d[@"timestamp"] = [ts isKindOfClass:NSDate.class] ? @(ts.timeIntervalSince1970) : NSNull.null;
                d[@"playing"] = @(playing);
                d[@"pid"] = @(pid);

                NSData *art = info[@"kMRMediaRemoteNowPlayingInfoArtworkData"];
                NSString *artID = nil;
                if ([art isKindOfClass:NSData.class] && art.length > 0) {
                    id ident = info[@"kMRMediaRemoteNowPlayingInfoArtworkIdentifier"];
                    artID = [ident isKindOfClass:NSString.class]
                        ? ident : [NSString stringWithFormat:@"%lu-%lu", (unsigned long)art.length, (unsigned long)art.hash];
                }
                d[@"artworkId"] = artID ?: (id)NSNull.null;

                // Одинаковые состояния не дублируем; обложку шлём только при смене.
                NSData *key = [NSJSONSerialization dataWithJSONObject:d options:0 error:nil];
                NSString *line = key ? [[NSString alloc] initWithData:key encoding:NSUTF8StringEncoding] : nil;
                if (line && [line isEqualToString:lastLine]) return;
                lastLine = line;
                if (artID && ![artID isEqualToString:lastArtwork]) d[@"artwork"] = [art base64EncodedStringWithOptions:0];
                lastArtwork = artID;
                write_line(d);
            });
        });
    });
}

static void *read_commands(void *unused) {
    char buf[64];
    while (fgets(buf, sizeof buf, stdin)) {
        // Коды MRMediaRemoteCommand: 0 play, 1 pause, 2 toggle, 4 next, 5 previous.
        int cmd = -1;
        if (!strncmp(buf, "toggle", 6)) cmd = 2;
        else if (!strncmp(buf, "play", 4)) cmd = 0;
        else if (!strncmp(buf, "pause", 5)) cmd = 1;
        else if (!strncmp(buf, "next", 4)) cmd = 4;
        else if (!strncmp(buf, "prev", 4)) cmd = 5;
        if (cmd >= 0 && sendCommand) {
            sendCommand(cmd, nil);
            dispatch_after(dispatch_time(DISPATCH_TIME_NOW, 300 * NSEC_PER_MSEC), queue, ^{ emit(); });
        }
    }
    // Artifact закрылся — stdin кончился.
    exit(0);
}

void saturn_music_run(void *interp, void *cv) {
    void *h = dlopen("/System/Library/PrivateFrameworks/MediaRemote.framework/MediaRemote", RTLD_NOW);
    if (!h) exit(2);
    getInfo = (MRGetInfo)dlsym(h, "MRMediaRemoteGetNowPlayingInfo");
    getPlaying = (MRGetBool)dlsym(h, "MRMediaRemoteGetNowPlayingApplicationIsPlaying");
    getPid = (MRGetPid)dlsym(h, "MRMediaRemoteGetNowPlayingApplicationPID");
    sendCommand = (MRSend)dlsym(h, "MRMediaRemoteSendCommand");
    MRRegister reg = (MRRegister)dlsym(h, "MRMediaRemoteRegisterForNowPlayingNotifications");
    if (!getInfo || !getPlaying || !getPid) exit(3);

    queue = dispatch_queue_create("saturn.music", DISPATCH_QUEUE_SERIAL);
    if (reg) reg(queue);
    const char *names[] = {
        "kMRMediaRemoteNowPlayingInfoDidChangeNotification",
        "kMRMediaRemoteNowPlayingApplicationIsPlayingDidChangeNotification",
        "kMRMediaRemoteNowPlayingApplicationDidChangeNotification",
    };
    for (int i = 0; i < 3; i++) {
        NSString *__unsafe_unretained *sym = (NSString *__unsafe_unretained *)dlsym(h, names[i]);
        NSString *name = sym ? *sym : @(names[i]);
        [NSNotificationCenter.defaultCenter addObserverForName:name object:nil queue:nil
                                                    usingBlock:^(NSNotification *n) { dispatch_async(queue, ^{ emit(); }); }];
    }

    pthread_t t;
    pthread_create(&t, NULL, read_commands, NULL);

    // Уведомления приходят не от всех плееров — подстраховываемся редким опросом.
    dispatch_source_t timer = dispatch_source_create(DISPATCH_SOURCE_TYPE_TIMER, 0, 0, queue);
    dispatch_source_set_timer(timer, DISPATCH_TIME_NOW, 2 * NSEC_PER_SEC, 200 * NSEC_PER_MSEC);
    dispatch_source_set_event_handler(timer, ^{ emit(); });
    dispatch_resume(timer);
    CFRunLoopRun();
}
