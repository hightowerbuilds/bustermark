#import <Foundation/Foundation.h>
#import <ImageIO/ImageIO.h>
#include <string.h>

bool bm_trash_file(const char *path, char *result, size_t capacity) {
    @autoreleasepool {
        NSString *name = [NSString stringWithUTF8String:path];
        NSURL *destination = nil;
        NSError *error = nil;
        BOOL ok = [[NSFileManager defaultManager] trashItemAtURL:[NSURL fileURLWithPath:name]
            resultingItemURL:&destination error:&error];
        NSString *message = ok ? destination.path : error.localizedDescription;
        snprintf(result, capacity, "%s", (message ?: @"Could not move the item to Trash").UTF8String);
        return ok;
    }
}

bool bm_image_dimensions(const unsigned char *bytes, size_t length, size_t *width, size_t *height) {
    @autoreleasepool {
        NSData *data = [NSData dataWithBytesNoCopy:(void *)bytes length:length freeWhenDone:NO];
        CGImageSourceRef source = CGImageSourceCreateWithData((__bridge CFDataRef)data,
            (__bridge CFDictionaryRef)@{(__bridge NSString *)kCGImageSourceShouldCache: @NO});
        if (!source) return false;
        NSDictionary *properties = CFBridgingRelease(CGImageSourceCopyPropertiesAtIndex(source, 0, NULL));
        CFRelease(source);
        *width = [properties[(__bridge NSString *)kCGImagePropertyPixelWidth] unsignedIntegerValue];
        *height = [properties[(__bridge NSString *)kCGImagePropertyPixelHeight] unsignedIntegerValue];
        return *width > 0 && *height > 0;
    }
}
