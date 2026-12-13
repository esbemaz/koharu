//! Page ops.

use std::{io::Cursor, slice};

use kurbo::{Affine, BezPath};

use super::Run;
use crate::{
    Background, Content, Created, Error, Hash, Layer, Page, PageId, Path, Projection, Rect, Ref,
    Result, Size, Transform, project::ids,
};

impl Run<'_, '_> {
    #[allow(clippy::too_many_arguments)]
    pub(super) fn add_page(
        &mut self,
        op: usize,
        id: Option<&Ref>,
        index: usize,
        size: Option<Size>,
        background: Option<&Hash>,
        region: Option<Rect>,
        name: Option<&str>,
    ) -> Result<()> {
        // A page made from a file takes the size of what it shows of it.
        let (size, background) = match (size, background) {
            (Some(size), None) if region.is_none() => (size, None),
            (None, Some(file)) => {
                let background = Background {
                    file: *file,
                    visible: true,
                    region,
                };
                (self.shown(op, &background)?, Some(background))
            }
            _ => {
                return Err(Error::invalid(
                    op,
                    "a page takes a size or a background, and a region only with a background",
                ));
            }
        };
        if size.width == 0 || size.height == 0 {
            return Err(Error::invalid(op, "a page needs a nonzero size"));
        }
        if index > self.project.order.len() {
            return Err(Error::invalid(
                op,
                format!("index {index} is past the last page"),
            ));
        }
        let (uuid, label) = self.new_id(op, id)?;
        let id = PageId(uuid);
        self.project.order.insert(index, id);
        self.project.pages.insert(
            id,
            Page {
                id,
                size,
                background,
                name: name.map(str::to_owned),
                layers: Vec::new(),
            },
        );
        self.created.push(Created::Page { id, label });
        Ok(())
    }

    pub(super) fn move_page(&mut self, op: usize, page: &Ref, index: usize) -> Result<()> {
        let id = self.page(page)?;
        if index >= self.project.order.len() {
            return Err(Error::invalid(
                op,
                format!("index {index} is past the last page"),
            ));
        }
        let order = &mut self.project.order;
        let from = order.index_of(&id).expect("every page is in the order");
        order.remove(from);
        order.insert(index, id);
        Ok(())
    }

    /// A new background must show a part of the page's size.
    pub(super) fn set_background(
        &mut self,
        op: usize,
        page: &Ref,
        background: Option<&Background>,
    ) -> Result<()> {
        let id = self.page(page)?;
        if let Some(background) = background {
            let size = self.shown(op, background)?;
            let page = &self.project.pages[&id];
            if size != page.size {
                return Err(Error::invalid(
                    op,
                    format!(
                        "file {} shows {}×{}, but the page is {}×{}",
                        background.file, size.width, size.height, page.size.width, page.size.height
                    ),
                ));
            }
        }
        self.project
            .pages
            .get_mut(&id)
            .expect("the page was just found")
            .background = background.copied();
        Ok(())
    }

    /// The size of what `background` shows of its file: the whole file, or
    /// its region, which must lie inside the file and not be empty.
    fn shown(&self, op: usize, background: &Background) -> Result<Size> {
        let file = self.image_size(op, &background.file)?;
        let Some(region) = background.region else {
            return Ok(file);
        };
        let fits = |at: i32, length: u32, within: u32| {
            u32::try_from(at).is_ok_and(|at| {
                length > 0 && at.checked_add(length).is_some_and(|end| end <= within)
            })
        };
        if !(fits(region.x, region.width, file.width) && fits(region.y, region.height, file.height))
        {
            return Err(Error::invalid(
                op,
                format!(
                    "region {}×{} at {}, {} isn't inside file {}, which is {}×{}",
                    region.width,
                    region.height,
                    region.x,
                    region.y,
                    background.file,
                    file.width,
                    file.height
                ),
            ));
        }
        Ok(Size {
            width: region.width,
            height: region.height,
        })
    }

    /// The page below joins this one under it, keeping this page's place
    /// and id, so what showed it shows the merged page. Its layers keep
    /// their ids and pixels, moved down whole; only the backgrounds are
    /// joined, into the one background a page holds. The edit's snapshot
    /// is the way back, as for every edit.
    pub(super) fn merge_page_down(&mut self, op: usize, page: &Ref) -> Result<()> {
        let id = self.page(page)?;
        let order = &self.project.order;
        let at = order.index_of(&id).expect("every page is in the order");
        let Some(below) = order.get(at + 1).copied() else {
            return Err(Error::invalid(op, "there is no page below to merge with"));
        };
        let above = self.project.pages[&id].clone();
        let under = self.project.pages[&below].clone();
        let size = Size {
            width: above.size.width.max(under.size.width),
            height: above
                .size
                .height
                .checked_add(under.size.height)
                .ok_or_else(|| Error::invalid(op, "the merged page would be too tall"))?,
        };
        let background = self.merged_background(op, &above, &under, size)?;
        let mut layers = std::mem::take(
            &mut self
                .project
                .pages
                .get_mut(&below)
                .expect("the page below was just found")
                .layers,
        );
        for layer in &mut layers {
            shift(op, layer, above.size.height)?;
            for layer in ids(slice::from_ref(layer)) {
                self.project.index.insert(layer, id);
            }
        }
        self.project.pages.remove(&below);
        self.project.order.retain(|page| *page != below);
        let page = self
            .project
            .pages
            .get_mut(&id)
            .expect("the page was just found");
        page.size = size;
        page.background = background;
        if page.name.is_none() {
            page.name = under.name;
        }
        page.layers.extend(layers);
        Ok(())
    }

    /// The two backgrounds as one of the merged page's size. Two regions of
    /// one strip, the lower right under the upper, stay that file showing
    /// both, so merging pages a strip was cut into loses nothing and a
    /// further merge down joins the next region the same way. Any other
    /// pair is drawn into a new file, each at its page's place, left-aligned
    /// and unresized, over transparency where the narrower page leaves the
    /// merged width empty. A background only one page shows stays hidden
    /// out of the join; one neither shows is joined and stays hidden.
    fn merged_background(
        &self,
        op: usize,
        above: &Page,
        under: &Page,
        size: Size,
    ) -> Result<Option<Background>> {
        let (Some(top), Some(bottom)) = (above.background, under.background) else {
            if above.background.is_none() && under.background.is_none() {
                return Ok(None);
            }
            return self.joined_background(op, above, under, size).map(Some);
        };
        if let (Some(upper), Some(lower)) = (top.region, bottom.region)
            && top.file == bottom.file
            && top.visible == bottom.visible
            && above.size.width == under.size.width
            && upper.x == lower.x
            && upper.width == lower.width
            && i64::from(upper.y) + i64::from(upper.height) == i64::from(lower.y)
        {
            return Ok(Some(Background {
                file: top.file,
                visible: top.visible,
                region: Some(Rect {
                    height: upper.height + lower.height,
                    ..upper
                }),
            }));
        }
        self.joined_background(op, above, under, size).map(Some)
    }

    /// `merged_background`'s new file: the backgrounds drawn into one PNG,
    /// stored by its hash as an imported file is.
    fn joined_background(
        &self,
        op: usize,
        above: &Page,
        under: &Page,
        size: Size,
    ) -> Result<Background> {
        // The renderer's largest surface, so a join it could never draw
        // fails here instead of allocating past it.
        if u64::from(size.width) * u64::from(size.height) > 1 << 28 {
            return Err(Error::invalid(
                op,
                format!(
                    "the merged page would be {}×{}, too large to join its backgrounds",
                    size.width, size.height
                ),
            ));
        }
        let visible = [above, under]
            .iter()
            .any(|page| page.background.is_some_and(|background| background.visible));
        let mut joined = image::RgbaImage::new(size.width, size.height);
        for (page, top) in [(above, 0), (under, above.size.height)] {
            let Some(background) = page.background else {
                continue;
            };
            if visible && !background.visible {
                continue;
            }
            let bytes = self.tx.blob(&background.file)?;
            let image = image::load_from_memory(&bytes).map_err(|error| {
                Error::invalid(
                    op,
                    format!("file {} isn't an image: {error}", background.file),
                )
            })?;
            image::imageops::overlay(
                &mut joined,
                &background.crop(&image).into_rgba8(),
                0,
                i64::from(top),
            );
        }
        let mut png = Vec::new();
        image::DynamicImage::ImageRgba8(joined)
            .write_to(&mut Cursor::new(&mut png), image::ImageFormat::Png)
            .map_err(|error| Error::invalid(op, error.to_string()))?;
        Ok(Background {
            file: self.tx.put_blob(&png)?,
            visible,
            region: None,
        })
    }

    /// Its layers and their pixels go with it.
    pub(super) fn remove_page(&mut self, page: &Ref) -> Result<()> {
        let id = self.page(page)?;
        while !self.project.pages[&id].layers.is_empty() {
            let layer = self.project.take(id, &[0]);
            self.forget(&layer);
        }
        self.project.pages.remove(&id);
        self.project.order.retain(|page| *page != id);
        Ok(())
    }
}

/// `layer` and everything inside it, moved down `by` whole pixels: each
/// kind's own geometry, a block's source and translation and its mask's and
/// clean-up's offsets alike, where a free transform moves only what it
/// draws. Pixels never resample, so a picture's offset just grows.
fn shift(op: usize, layer: &mut Layer, by: u32) -> Result<()> {
    let down = Affine::translate((0.0, f64::from(by)));
    let offset = |at: &mut i32| {
        *at = i32::try_from(i64::from(*at) + i64::from(by))
            .map_err(|_| Error::invalid(op, "a layer would move out of range"))?;
        Ok::<(), Error>(())
    };
    let path = |path: &mut Path| {
        let mut moved = BezPath::from(&*path);
        moved.apply_affine(down);
        *path = Path::try_from(moved.to_svg()).expect("kurbo writes path data it reads");
    };
    match &mut layer.content {
        Content::Group(_) => {}
        Content::Image(image) => {
            image.transform = Transform::from(down * Affine::from(image.transform));
        }
        Content::Raster(raster) => offset(&mut raster.offset.y)?,
        Content::Mask(mask) => offset(&mut mask.offset.y)?,
        Content::Shape(shape) => path(&mut shape.path),
        Content::Panel(panel) => path(&mut panel.outline),
        Content::Balloon(balloon) => path(&mut balloon.outline),
        Content::Text(text) => {
            text.transform = Projection::from(down) * text.transform;
        }
        Content::Block(block) => {
            block.source.transform = Projection::from(down) * block.source.transform;
            if let Some(translation) = &mut block.translation {
                translation.transform = Projection::from(down) * translation.transform;
            }
            offset(&mut block.mask.content.offset.y)?;
            offset(&mut block.cleanup.content.offset.y)?;
        }
    }
    for child in &mut layer.children {
        shift(op, child, by)?;
    }
    Ok(())
}
